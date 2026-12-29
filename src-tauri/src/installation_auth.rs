//! Anonymous installation proof. No account or shared client secret. The key for voice
//! stays in the system's credential store, without a fallback. Reports have their own key.
use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

type Error = &'static str;
struct Session {
    origin: String,
    identity: Identity,
    key: Ed25519KeyPair,
    access: Option<(String, Instant)>,
    /// Seconds between this computer's clock and the server's.
    clock: i64,
}
/// Two unrelated installations for the server. Losing the key for reports costs nothing.
#[derive(Clone, Copy, PartialEq)]
pub enum Identity {
    Voice,
    Reports,
}
impl Identity {
    fn session(self) -> &'static Mutex<Option<Session>> {
        static SESSIONS: [Mutex<Option<Session>>; 2] = [Mutex::const_new(None), Mutex::const_new(None)];
        &SESSIONS[self as usize]
    }
}
/// The user turned reports off, and their key is gone.
pub async fn forget_reports() {
    *Identity::Reports.session().lock().await = None;
}
fn hash(bytes: &[u8]) -> String {
    B64.encode(Sha256::digest(bytes))
}
fn timestamp() -> Result<u64, Error> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| "clock")
}
pub fn random_id() -> Result<String, Error> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "random")?;
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}
async fn ensure_session(
    state: &mut Option<Session>,
    identity: Identity,
    origin: String,
    authorize: bool,
) -> Result<(), Error> {
    if state
        .as_ref()
        .is_none_or(|session| session.origin != origin)
    {
        let key_origin = origin.clone();
        let key = tauri::async_runtime::spawn_blocking(move || match identity {
            Identity::Voice => crate::installation_credentials::load_key(&key_origin, authorize),
            Identity::Reports => crate::diagnostics::load_key(),
        })
        .await
        .map_err(|_| "credential-store")??;
        *state = Some(Session {
            origin,
            identity,
            key,
            access: None,
            clock: 0,
        });
    }
    Ok(())
}

/// Preflight before recording; interactive access is only requested by an explicit recovery action.
pub async fn prepare(authorize: bool) -> Result<(), Error> {
    let origin = crate::build_backend::url("/v1/auth/token")?
        .origin()
        .ascii_serialization();
    let mut state = Identity::Voice.session().lock().await;
    ensure_session(&mut state, Identity::Voice, origin, authorize).await
}

impl Session {
    fn jwk(&self) -> Value {
        json!({"kty":"OKP", "crv":"Ed25519", "x":B64.encode(self.key.public_key().as_ref())})
    }
    fn key_id(&self) -> String {
        // RFC 7638 canonical member order for an OKP public key.
        hash(
            format!(
                "{{\"crv\":\"Ed25519\",\"kty\":\"OKP\",\"x\":\"{}\"}}",
                B64.encode(self.key.public_key().as_ref())
            )
            .as_bytes(),
        )
    }
    fn proof(
        &self,
        url: &tauri::Url,
        body: &[u8],
        content_type: &str,
        id: Option<&str>,
        nonce: Option<&str>,
        access: Option<&str>,
    ) -> Result<String, Error> {
        let header = json!({"alg":"EdDSA", "typ":"dpop+jwt", "jwk":self.jwk()});
        let mut claims = json!({"htm":"POST", "htu":url.as_str(), "iat":timestamp()?.saturating_add_signed(self.clock), "jti":random_id()?, "bht":hash(body), "ct":content_type});
        if let Some(id) = id {
            claims["rid"] = json!(id);
        }
        if let Some(nonce) = nonce {
            claims["nonce"] = json!(nonce);
        }
        if let Some(access) = access {
            claims["ath"] = json!(hash(access.as_bytes()));
        }
        let input = format!(
            "{}.{}",
            B64.encode(header.to_string()),
            B64.encode(claims.to_string())
        );
        Ok(format!(
            "{}.{}",
            input,
            B64.encode(self.key.sign(input.as_bytes()).as_ref())
        ))
    }
    async fn renew(&mut self, client: &reqwest::Client) -> Result<(), Error> {
        let challenge_url = crate::build_backend::url("/v1/auth/challenge")?;
        let challenge = small_json(
            client
                .post(challenge_url)
                .json(&json!({"keyId":self.key_id()}))
                .send()
                .await
                .map_err(|_| "auth-network")?,
        )
        .await?;
        let nonce = challenge
            .get("nonce")
            .and_then(Value::as_str)
            .filter(|s| s.len() <= 2048)
            .ok_or("auth-response")?;
        // A wrong clock would make the server refuse every signature.
        if let Some(server) = challenge.get("time").and_then(Value::as_i64) {
            let difference = server - timestamp()? as i64;
            self.clock = if difference.abs() > 2 { difference } else { 0 };
        }
        let url = crate::build_backend::url("/v1/auth/token")?;
        let body: &[u8] = match self.identity {
            Identity::Voice => b"{}",
            Identity::Reports => br#"{"scope":"reports"}"#,
        };
        let proof = self.proof(&url, body, "application/json", None, Some(nonce), None)?;
        let started = Instant::now();
        let result = small_json(
            client
                .post(url)
                .header("dpop", sensitive(&proof)?)
                .header("content-type", "application/json")
                .body(body.to_vec())
                .send()
                .await
                .map_err(|_| "auth-network")?,
        )
        .await?;
        let token = result
            .get("access_token")
            .and_then(Value::as_str)
            .filter(|s| s.len() <= 4096)
            .ok_or("auth-response")?;
        let ttl = result
            .get("expires_in")
            .and_then(Value::as_u64)
            .filter(|n| (60..=300).contains(n))
            .ok_or("auth-response")?;
        if result.get("token_type").and_then(Value::as_str) != Some("DPoP") {
            return Err("auth-response");
        }
        self.access = Some((token.to_owned(), started + Duration::from_secs(ttl - 30)));
        Ok(())
    }
}
fn sensitive(value: &str) -> Result<reqwest::header::HeaderValue, Error> {
    let mut header = reqwest::header::HeaderValue::from_str(value).map_err(|_| "auth-header")?;
    header.set_sensitive(true);
    Ok(header)
}
async fn small_json(mut response: reqwest::Response) -> Result<Value, Error> {
    if !response.status().is_success() {
        return Err("auth-rejected");
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "auth-response")? {
        if body.len() + chunk.len() > 8192 {
            return Err("auth-response");
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "auth-response")
}
async fn headers(
    identity: Identity,
    client: &reqwest::Client,
    endpoint: &str,
    body: &[u8],
    content_type: &str,
    id: Option<&str>,
    rejected: Option<&str>,
) -> Result<(tauri::Url, String, String), Error> {
    let url = crate::build_backend::url(endpoint)?;
    let origin = url.origin().ascii_serialization();
    let mut state = identity.session().lock().await;
    ensure_session(&mut state, identity, origin, false).await?;
    let session = state.as_mut().ok_or("auth-session")?;
    if rejected.is_some_and(|old| {
        session
            .access
            .as_ref()
            .is_some_and(|(token, _)| token == old)
    }) {
        session.access = None;
    }
    if session
        .access
        .as_ref()
        .is_none_or(|(_, until)| *until <= Instant::now())
    {
        session.renew(client).await?;
    }
    let access = &session.access.as_ref().ok_or("auth-session")?.0;
    let proof = session.proof(&url, body, content_type, id, None, Some(access))?;
    Ok((url, access.clone(), proof))
}
/// Only an explicit 401 permits one renewal/retry. Never retry timeouts or ambiguous paid requests.
pub async fn post(
    identity: Identity,
    client: &reqwest::Client,
    endpoint: &str,
    body: Vec<u8>,
    content_type: &str,
    id: Option<&str>,
) -> Result<reqwest::Response, Error> {
    let mut rejected = None;
    for attempt in 0..2 {
        let (url, access, proof) = headers(
            identity,
            client,
            endpoint,
            &body,
            content_type,
            id,
            rejected.as_deref(),
        )
        .await?;
        let mut request = client
            .post(url)
            .header(
                reqwest::header::AUTHORIZATION,
                sensitive(&format!("DPoP {access}"))?,
            )
            .header("dpop", sensitive(&proof)?)
            .header("content-type", content_type)
            .body(body.clone());
        if let Some(id) = id {
            request = request.header("x-voice-request-id", id);
        }
        let response = request.send().await.map_err(|_| "backend-network")?;
        if response.status() != reqwest::StatusCode::UNAUTHORIZED || attempt == 1 {
            return Ok(response);
        }
        rejected = Some(access);
    }
    Err("auth-rejected")
}
