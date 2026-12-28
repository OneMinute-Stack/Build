import { findMatches, type SearchOptions } from "../services/search";
self.onmessage = (
  event: MessageEvent<{
    content: string;
    options: SearchOptions;
    limit: number;
  }>,
) => {
  try {
    self.postMessage({
      result: findMatches(
        event.data.content,
        event.data.options,
        event.data.limit,
      ),
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
