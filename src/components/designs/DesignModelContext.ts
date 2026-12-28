import { createContext } from 'react';

export const DesignModelContext = createContext<{ workspace: string; tools: HTMLDivElement | null } | null>(null);
