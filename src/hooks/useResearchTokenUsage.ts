import { useEffect, useState } from "react";
import type { LoadResearchTokenUsage, ResearchTokenUsage } from "../services/researchAI/tokenUsage";

export function useResearchTokenUsage(turnId: string | undefined, load: LoadResearchTokenUsage | undefined) {
  const [state, setState] = useState<{ data?: ResearchTokenUsage; error?: string }>({});
  useEffect(() => {
    let active = true;
    setState({});
    if (!turnId || !load) { setState({ data: { model: null, usage: null } }); return; }
    void load(turnId).then(data => { if (active) setState({ data }); }, error => {
      if (active) setState({ error: String(error) });
    });
    return () => { active = false; };
  }, [turnId, load]);
  return state;
}
