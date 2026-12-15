export const DISCLAIMER = "Simulation only — not financial advice.";

export function Disclaimer() {
  return (
    <p role="note" className="font-mono text-[11px] text-warn">
      {DISCLAIMER}
    </p>
  );
}
