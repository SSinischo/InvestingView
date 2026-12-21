import { useEffect, useRef, useState } from 'react';
import { StickyNote } from 'lucide-react';
import { useNotes } from '../../store/notes';
import { timeAgo } from '../../lib/format';

/** Per-symbol notes with autosave (debounced while typing, flushed on blur and unmount). */
export function NotesCard({ symbol, compact }: { symbol: string; compact?: boolean }) {
  const note = useNotes((s) => s.notes[symbol]);
  const setNote = useNotes((s) => s.setNote);
  const [text, setText] = useState(note?.text ?? '');
  const [open, setOpen] = useState(!!note?.text);
  const dirty = useRef(false);
  const latest = useRef(text);
  latest.current = text;

  // Reload when switching symbols (saving any pending edit for the previous one first).
  useEffect(() => {
    setText(useNotes.getState().notes[symbol]?.text ?? '');
    setOpen(!!useNotes.getState().notes[symbol]?.text);
    dirty.current = false;
    return () => {
      if (dirty.current) setNote(symbol, latest.current);
      dirty.current = false;
    };
  }, [symbol, setNote]);

  // Apply cloud-synced note updates that arrive while this card is mounted and untouched.
  useEffect(() => {
    if (dirty.current) return;
    const remote = note?.text ?? '';
    setText(remote);
    if (remote) setOpen(true);
  }, [note?.text]);

  useEffect(() => {
    if (!dirty.current) return;
    const id = setTimeout(() => {
      setNote(symbol, text);
      dirty.current = false;
    }, 600);
    return () => clearTimeout(id);
  }, [text, symbol, setNote]);

  if (!open)
    return (
      <button className={`flex w-full items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-left text-sm text-muted hover:bg-hover ${compact ? '' : 'mb-6'}`} onClick={() => setOpen(true)}>
        <StickyNote size={15} /> Add a note for {symbol}…
      </button>
    );
  return (
    <section className={compact ? '' : 'mb-6'}>
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-base font-semibold">
          <StickyNote size={16} className="text-[#fbc02d]" /> My notes
        </h3>
        <span className="text-[11px] text-muted">{note?.updated ? `Saved ${timeAgo(note.updated)}` : 'Autosaves as you type'}</span>
      </div>
      <textarea
        className="input min-h-[84px] w-full resize-y py-1.5 text-sm leading-snug"
        placeholder="Thesis, key levels, earnings plan, reminders…"
        value={text}
        autoFocus={!note?.text}
        onChange={(e) => {
          dirty.current = true;
          setText(e.target.value);
        }}
        onBlur={() => {
          if (dirty.current) setNote(symbol, text);
          dirty.current = false;
        }}
      />
    </section>
  );
}
