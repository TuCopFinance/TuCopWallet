// Redesign B measurements (ui-ux reglas-visuales-b). Shared pieces apply these
// by default so screens do not set their own margins or radii. Compact screens
// (src/styles/screenSize.ts) get tighter padding and section gaps; the screen
// margin stays 16 everywhere.
import { compact } from 'src/styles/screenSize'

export const Layout = {
  screenMargin: 16,
  cardPadding: compact(16, 12),
  tilePadding: compact(14.5, 12),
  cardGap: 8,
  sectionGap: compact(24, 16),
  listRadius: 16,
  tileRadius: 18,
  blockRadius: 20,
} as const
