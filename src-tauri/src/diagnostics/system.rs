//! The few facts about the computer that explain a failure, and nothing that identifies it.
use std::path::Path;

fn tidy(version: &str) -> Option<String> {
    let version: String = version.trim().chars().filter(|c| c.is_ascii_alphanumeric() || " ._-".contains(*c)).take(40).collect();
    version.starts_with(|c: char| c.is_ascii_alphanumeric()).then_some(version)
}

/// `15.5`, `10.0.26100` or `ubuntu 24.04`
pub fn version() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let mut bytes = [0u8; 32];
        let length = sysctl(c"kern.osproductversion", &mut bytes)?;
        tidy(std::str::from_utf8(&bytes[..length]).ok()?.trim_end_matches('\0'))
    }
    #[cfg(windows)]
    {
        use windows::{Wdk::System::SystemServices::RtlGetVersion, Win32::System::SystemInformation::OSVERSIONINFOW};
        let mut info = OSVERSIONINFOW { dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32, ..Default::default() };
        unsafe { RtlGetVersion(&mut info) }.is_ok().then_some(())?;
        tidy(&format!("{}.{}.{}", info.dwMajorVersion, info.dwMinorVersion, info.dwBuildNumber))
    }
    #[cfg(target_os = "linux")]
    {
        let text = std::fs::read_to_string("/etc/os-release").ok()?;
        let value = |name: &str| text.lines().find_map(|line| Some(line.strip_prefix(name)?.trim_matches('"').to_owned()));
        tidy(&format!("{} {}", value("ID=")?, value("VERSION_ID=").unwrap_or_default()))
    }
}

/// When the computer started, in seconds. It moves a little when the clock is corrected.
pub fn boot_time() -> Option<i64> {
    #[cfg(target_os = "macos")]
    {
        let mut bytes = [0u8; size_of::<libc::timeval>()];
        (sysctl(c"kern.boottime", &mut bytes)? == bytes.len()).then(|| i64::from_ne_bytes(bytes[..8].try_into().unwrap()))
    }
    #[cfg(windows)]
    {
        let running = unsafe { windows::Win32::System::SystemInformation::GetTickCount64() } / 1000;
        Some(chrono::Utc::now().timestamp() - running as i64)
    }
    #[cfg(target_os = "linux")]
    {
        std::fs::read_to_string("/proc/stat").ok()?.lines().find_map(|line| line.strip_prefix("btime ")?.trim().parse().ok())
    }
}

#[cfg(target_os = "macos")]
fn sysctl(name: &std::ffi::CStr, bytes: &mut [u8]) -> Option<usize> {
    let mut length = bytes.len();
    let result = unsafe { libc::sysctlbyname(name.as_ptr(), bytes.as_mut_ptr().cast(), &mut length, std::ptr::null_mut(), 0) };
    (result == 0).then_some(length)
}

/// Whether this app was signed by an Apple developer. Unsigned builds fail in ways of their own.
pub fn signed() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return Some(crate::installation_credentials::is_signed());
    #[cfg(not(target_os = "macos"))]
    None
}

// Logging out ends Linux apps with a signal, without the normal way to close. That is not
// a crash either, so the handler removes the session's file before the process ends.
#[cfg(unix)]
mod termination {
    use std::{ptr::null_mut, sync::atomic::{AtomicPtr, Ordering}};
    pub static PATH: AtomicPtr<libc::c_char> = AtomicPtr::new(null_mut());

    // Only functions that are allowed inside a signal handler.
    pub extern "C" fn end(signal: libc::c_int) {
        let path = PATH.load(Ordering::Acquire);
        unsafe {
            if !path.is_null() {
                libc::unlink(path);
            }
            libc::signal(signal, libc::SIG_DFL);
            libc::raise(signal);
        }
    }
}
pub fn remove_on_termination(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else { return };
        // Kept for the whole process, because the handler can run at any moment.
        termination::PATH.store(path.into_raw(), std::sync::atomic::Ordering::Release);
        for signal in [libc::SIGTERM, libc::SIGHUP, libc::SIGINT] {
            unsafe {
                let handler = termination::end as extern "C" fn(libc::c_int);
                let previous = libc::signal(signal, handler as libc::sighandler_t);
                // `nohup` and similar tools have already decided about this signal.
                if previous == libc::SIG_IGN {
                    libc::signal(signal, previous);
                }
            }
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}
pub fn forget_termination() {
    #[cfg(unix)]
    termination::PATH.store(std::ptr::null_mut(), std::sync::atomic::Ordering::Release);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_this_computer() {
        let version = version().unwrap();
        assert!(version.len() <= 40 && version.contains(|c: char| c.is_ascii_digit()), "{version}");
        let boot = boot_time().unwrap();
        assert!((0..chrono::Utc::now().timestamp()).contains(&boot));
        assert_eq!(boot, boot_time().unwrap());
        assert_eq!(tidy("  24.04 (Noble)/x\n").as_deref(), Some("24.04 Noblex"));
        assert_eq!(tidy("()"), None);
    }
}
