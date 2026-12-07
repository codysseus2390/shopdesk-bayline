import { TvShopArt } from "./tv-marks";

/** Shop-floor backdrop shared by both TV screens. Art stays behind the type. */
export function TvBackground() {
  return (
    <div className="tvx-bg" aria-hidden="true">
      <div className="tvx-bg-art">
        <TvShopArt />
      </div>
    </div>
  );
}
