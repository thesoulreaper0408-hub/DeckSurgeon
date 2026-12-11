import React from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: ['←', '→'], description: 'Previous or next slide in Findings' },
  { keys: ['B'], description: 'Start the five-second test' },
  { keys: ['1'], description: 'Filter by Skeptical Investor / CFO' },
  { keys: ['2'], description: 'Filter by Distracted 5-Sec Cold Visitor' },
  { keys: ['3'], description: 'Filter by Direct-Response Copywriter' },
  { keys: ['0'], description: 'Reset all persona & severity filters (Show All)' },
  { keys: ['Esc'], description: 'Close dialog or cancel audit' },
  { keys: ['?'], description: 'Toggle this keyboard shortcuts reference' },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="fixed inset-0 z-50 bg-[#F4F4F1]/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-md w-full bg-[#FFFFFF] border border-[#ABB1B0] rounded-[6px] shadow-[0_8px_24px_rgba(0,0,0,0.65)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#D6D8D6] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#324E5B]" />
            <h2 className="text-sm font-semibold text-[#1F2629]">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="w-7 h-7 rounded-[4px] hover:bg-[#EBEDEB] inline-flex items-center justify-center text-[#465155] hover:text-[#1F2629]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 divide-y divide-[#D6D8D6]">
          {SHORTCUTS.map((item) => (
            <div
              key={item.description}
              className="py-2.5 flex items-center justify-between gap-4 text-xs"
            >
              <span className="text-[#465155]">{item.description}</span>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="font-mono-tabular px-2 py-0.5 rounded-[3px] bg-[#F7F7F4] border border-[#ABB1B0] text-[#1F2629] text-[11px] font-semibold"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="px-4 py-2.5 bg-[#F7F7F4] border-t border-[#D6D8D6] text-[11px] text-[#576266]">
          Shortcuts automatically pause while typing inside text fields.
        </div>
      </div>
    </div>
  );
};
