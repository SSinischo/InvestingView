import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface SymbolNote {
  text: string;
  updated: number;
}

interface NotesState {
  notes: Record<string, SymbolNote>;
  updatedAt: number;
  setNote: (symbol: string, text: string) => void;
}

/** Free-form trading notes per symbol (thesis, levels, reminders). Synced like the other stores. */
export const useNotes = create<NotesState>()(
  persist(
    (set) => ({
      notes: {},
      updatedAt: 0,
      setNote: (symbol, text) =>
        set((st) => {
          const notes = { ...st.notes };
          if (text.trim()) notes[symbol] = { text, updated: Date.now() };
          else delete notes[symbol];
          return { notes, updatedAt: Date.now() };
        }),
    }),
    { name: 'sv-notes', version: 1 },
  ),
);
