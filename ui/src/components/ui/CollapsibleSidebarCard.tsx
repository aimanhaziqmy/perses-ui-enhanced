import { Card, CardContent, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ChevronLeft from 'mdi-material-ui/ChevronLeft';
import ChevronRight from 'mdi-material-ui/ChevronRight';
import { type ReactNode, useState } from 'react';

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

function getBrowserLocalStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSidebarOpenState(
  storageKey: string,
  defaultOpen = true,
  storage: StorageReader | null = getBrowserLocalStorage(),
): boolean {
  if (!storage) {
    return defaultOpen;
  }
  try {
    const raw = storage.getItem(storageKey);
    if (raw === 'true') {
      return true;
    }
    if (raw === 'false') {
      return false;
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return defaultOpen;
}

export function writeSidebarOpenState(
  storageKey: string,
  open: boolean,
  storage: StorageWriter | null = getBrowserLocalStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(storageKey, String(open));
  } catch {
    // Ignore storage access errors in restricted frames
  }
}

export interface CollapsibleSidebarCardProps {
  title: string;
  collapsedLabel?: string;
  storageKey: string;
  defaultOpen?: boolean;
  width?: number;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  children: ReactNode;
}

export function CollapsibleSidebarCard({
  title,
  collapsedLabel,
  storageKey,
  defaultOpen = true,
  width = 224,
  icon,
  headerExtra,
  children,
}: CollapsibleSidebarCardProps) {
  const theme = useTheme();
  const [open, setOpen] = useState<boolean>(() => readSidebarOpenState(storageKey, defaultOpen));

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      writeSidebarOpenState(storageKey, next);
      return next;
    });
  };

  if (!open) {
    return (
      <Card
        sx={{
          width: 38,
          flexShrink: 0,
          display: { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          alignItems: 'center',
          bgcolor: theme.palette.surface?.bgSubtle ?? theme.palette.action.hover,
          py: 1,
          px: 0.5,
          gap: 1,
        }}
      >
        <Tooltip title={`Show ${title} sidebar`}>
          <IconButton size="small" onClick={handleToggle} aria-label={`Expand ${title} sidebar`}>
            <ChevronRight fontSize="small" />
          </IconButton>
        </Tooltip>
        <Typography
          variant="caption"
          fontWeight={600}
          color="text.secondary"
          sx={{
            writingMode: 'vertical-rl',
            textOrientation: 'mixed',
            cursor: 'pointer',
            userSelect: 'none',
          }}
          onClick={handleToggle}
        >
          {collapsedLabel ?? title}
        </Typography>
      </Card>
    );
  }

  return (
    <Card
      sx={{
        width,
        flexShrink: 0,
        display: { xs: 'none', md: 'flex' },
        flexDirection: 'column',
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{
          px: 1.25,
          py: 0.9,
          borderBottom: `1px solid ${theme.palette.surface?.borderSubtle ?? theme.palette.divider}`,
          bgcolor: theme.palette.surface?.bgSubtle ?? theme.palette.action.hover,
        }}
      >
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
          {icon}
          <Typography variant="caption" fontWeight={700} noWrap>
            {title}
          </Typography>
          {headerExtra}
        </Stack>
        <Tooltip title={`Collapse ${title} sidebar`}>
          <IconButton size="small" onClick={handleToggle} aria-label={`Collapse ${title} sidebar`}>
            <ChevronLeft fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <CardContent sx={{ p: 1.75 }}>{children}</CardContent>
    </Card>
  );
}
