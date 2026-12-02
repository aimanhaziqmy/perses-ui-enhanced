import '@mui/material/styles';

export interface SurfacePalette {
  bgCanvas: string;
  bgSurface: string;
  bgSidebar: string;
  bgHeader: string;
  bgSubtle: string;
  bgHover: string;
  bgActiveNav: string;
  borderSubtle: string;
  chartBarPurple: string;
  tableHeaderBg: string;
}

export interface ThresholdPalette {
  unknown: string;
  low: string;
  moderate: string;
  healthy: string;
  warning: string;
  critical: string;
}

declare module '@mui/material/styles' {
  interface Palette {
    surface: SurfacePalette;
    thresholds: ThresholdPalette;
  }
  interface PaletteOptions {
    surface?: SurfacePalette;
    thresholds?: ThresholdPalette;
  }
}
