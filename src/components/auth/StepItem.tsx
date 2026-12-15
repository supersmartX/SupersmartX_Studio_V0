interface StepItemProps {
  number: number;
  text: string;
  active?: boolean;
}

export function StepItem({ number, text, active = false }: StepItemProps) {
  return (
    <div className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all ${active ? 'bg-accent text-white' : 'bg-white/10 text-white/90'}`}>
      <span className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-semibold shrink-0 ${active ? 'bg-surface text-accent' : 'bg-white/15 text-white'}`}>
        {number}
      </span>
      <span className="text-sm font-medium">{text}</span>
    </div>
  );
}
