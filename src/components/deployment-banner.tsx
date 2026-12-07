import { useLayoutEffect, useRef } from "react";
import { deploymentInfo } from "@/lib/deployment-info";

export function DeploymentBanner() {
  const banner = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = banner.current;
    if (!element) return;
    const updateHeight = () => {
      document.documentElement.style.setProperty(
        "--deployment-banner-height",
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--deployment-banner-height");
    };
  }, []);

  if (deploymentInfo.environment !== "preview") return null;

  const shortSha =
    deploymentInfo.sha === "unknown SHA" ? deploymentInfo.sha : deploymentInfo.sha.slice(0, 12);
  return (
    <aside
      ref={banner}
      role="status"
      aria-label={`Preview deployment, branch ${deploymentInfo.branch}, commit ${deploymentInfo.sha}`}
      className="sticky top-0 z-40 break-words border-b border-amber-300/50 bg-amber-200 px-3 py-2 text-center font-mono text-xs font-bold tracking-wide text-amber-950 [overflow-wrap:anywhere]"
      title={`Preview deployment · ${deploymentInfo.branch} · ${deploymentInfo.sha}`}
    >
      PREVIEW BUILD · {deploymentInfo.branch} · {shortSha}
    </aside>
  );
}

export function DeploymentBadge() {
  const preview = deploymentInfo.environment === "preview";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${preview ? "bg-red-500/20 text-red-300" : "bg-secondary/15 text-secondary"}`}
    >
      <span
        className={`size-1.5 rounded-full ${preview ? "bg-red-400" : "live-dot bg-secondary"}`}
      />
      {preview ? "Preview" : deploymentInfo.environment === "production" ? "Live" : "Local"}
    </span>
  );
}
