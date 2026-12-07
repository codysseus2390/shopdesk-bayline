// Keep this brand asset in the repository so local, staging, and future hosting
// do not depend on Lovable's managed asset path.
export const cedarLogoUrl = "/bayline-mark.svg";
export const cedarGlowLogoUrl = "/bayline-mark.svg";

export function CedarLogo({
  className = "h-10",
  glow = false,
}: {
  className?: string;
  glow?: boolean;
}) {
  return (
    <img
      src={glow ? cedarGlowLogoUrl : cedarLogoUrl}
      alt="Bayline Auto Service"
      className={className}
    />
  );
}
