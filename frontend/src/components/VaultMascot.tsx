interface VaultMascotProps {
  isLive: boolean;
  isOver: boolean;
  isBusted: boolean;
  isBusy: boolean;
  safeCount: number;
  task?: string | null;
}

export function VaultMascot({ isLive, isOver, isBusted, isBusy, safeCount, task }: VaultMascotProps) {
  let line = "LET'S CRACK IT!";
  let mood: "idle" | "hype" | "win" | "bust" = "idle";

  if (task === "Opening Vault...") {
    line = "SHUFFLING MINES...";
    mood = "hype";
  } else if (task === "Cashing Out...") {
    line = "SECURING BAG...";
    mood = "win";
  } else if (isBusy) {
    line = "CRACKING LOCK...";
    mood = "hype";
  } else if (isBusted) {
    line = "TRAP HIT! RUN IT BACK";
    mood = "bust";
  } else if (isOver) {
    line = "BAG SECURED!";
    mood = "win";
  } else if (isLive && safeCount >= 3) {
    line = `${safeCount} STREAK! ON FIRE`;
    mood = "win";
  } else if (isLive && safeCount > 0) {
    line = "CLEAN HIT! ONE MORE?";
    mood = "hype";
  } else if (isLive) {
    line = "PICK A VAULT!";
    mood = "idle";
  }

  return (
    <div className={`vault-mascot mood-${mood}`} aria-hidden="true">
      <img src="/assets/mascot.webp" alt="" className="mascot-sprite" draggable={false} />
      <div className="mascot-bubble">{line}</div>
    </div>
  );
}
