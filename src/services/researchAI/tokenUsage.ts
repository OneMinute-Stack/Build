export type ResearchTokenUsage = {
  model: string | null;
  usage: null | {
    input_tokens: number; output_tokens: number; total_tokens: number | null;
    cached_input_tokens: number | null; cache_write_input_tokens: number | null; reasoning_output_tokens: number | null;
  };
};
export type LoadResearchTokenUsage = (turnId: string) => Promise<ResearchTokenUsage>;
