import { ImageResponse } from "next/og";

export const alt = "RoleRadar: find the new-grad roles that fit your resume";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The preview shown where the link is shared. */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 90,
          color: "#fff",
          background: "#1d4ed8",
        }}
      >
        <div style={{ fontSize: 40, opacity: 0.85 }}>RoleRadar</div>
        <div style={{ marginTop: 24, fontSize: 76, lineHeight: 1.1, maxWidth: 950 }}>
          Find the new-grad roles that fit your resume
        </div>
        <div style={{ marginTop: 36, fontSize: 32, opacity: 0.85 }}>
          Job feed, explained match scores and application tracker
        </div>
      </div>
    ),
    size,
  );
}
