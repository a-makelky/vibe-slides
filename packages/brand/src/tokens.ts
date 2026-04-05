export const brandTokens = {
  colors: {
    navy: "#000957",
    midBlue: "#344CB7",
    lightBlue: "#577BC1",
    electricTeal: "#2DD4BF",
    electricTealHover: "#26b8a5",
    offWhite: "#F8FAFC",
    white: "#FFFFFF",
    black: "#000000",
  },
  fonts: {
    display: "'Syne', -apple-system, BlinkMacSystemFont, sans-serif",
    body: "'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  radius: {
    sm: "8px",
    md: "14px",
    lg: "24px",
    xl: "32px",
  },
  shadow: {
    soft: "0 14px 40px rgba(0, 9, 87, 0.12)",
    frame: "0 22px 60px rgba(0, 9, 87, 0.22)",
  },
} as const;

export type BrandTokens = typeof brandTokens;

