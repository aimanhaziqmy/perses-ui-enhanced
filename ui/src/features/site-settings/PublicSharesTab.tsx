import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Check from 'mdi-material-ui/Check';
import ContentCopy from 'mdi-material-ui/ContentCopy';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import OpenInNew from 'mdi-material-ui/OpenInNew';
import Refresh from 'mdi-material-ui/Refresh';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  type PublicShareEntry,
  type PublicSharesConfig,
  deletePublicShare,
  fetchPublicShares,
  rotatePublicShare,
} from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';

export type PublicShareStatus = 'active' | 'expired';

export function getPublicShareStatus(share: Pick<PublicShareEntry, 'expiresAt'>, nowMs = Date.now()): PublicShareStatus {
  if (!share.expiresAt) return 'active';
  const parsed = Date.parse(share.expiresAt);
  if (Number.isNaN(parsed)) return 'active';
  return parsed <= nowMs ? 'expired' : 'active';
}

export function buildShareDashboardPath(share: Pick<PublicShareEntry, 'project' | 'dashboard'>): string {
  const params = new URLSearchParams({
    project: share.project,
    dashboard: share.dashboard,
  });
  return `/dashboards?${params.toString()}`;
}

export function buildRotatedShareEmbedUrl(
  share: Pick<PublicShareEntry, 'project' | 'dashboard' | 'panel'>,
  token: string,
  origin = typeof window !== 'undefined' ? window.location.origin : '',
): string {
  const params = new URLSearchParams();
  if (share.panel) {
    params.set('panel', share.panel);
  }
  params.set('share', token);
  return `${origin}/embed/projects/${encodeURIComponent(share.project)}/dashboards/${encodeURIComponent(share.dashboard)}?${params.toString()}`;
}

export function sortPublicShares(shares: PublicShareEntry[]): PublicShareEntry[] {
  return [...shares].sort((a, b) => {
    const ta = Date.parse(a.createdAt);
    const tb = Date.parse(b.createdAt);
    const va = Number.isNaN(ta) ? 0 : ta;
    const vb = Number.isNaN(tb) ? 0 : tb;
    if (vb !== va) return vb - va;
    return a.id.localeCompare(b.id);
  });
}

export function applyRotatedShareToConfig(
  prev: PublicSharesConfig | undefined,
  rotatedShare: PublicShareEntry,
  previousId?: string,
): PublicSharesConfig {
  if (!prev) return { shares: [rotatedShare] };
  const matchId = previousId ?? rotatedShare.id;
  const exists = prev.shares.some((s) => s.id === matchId || s.id === rotatedShare.id);
  return {
    shares: exists
      ? prev.shares.map((s) => (s.id === matchId || s.id === rotatedShare.id ? rotatedShare : s))
      : [rotatedShare, ...prev.shares],
  };
}

export function formatShareTimestamp(iso?: string): string {
  if (!iso) return 'Never';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

export function PublicSharesTab({ canEdit = false }: { canEdit?: boolean }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [pendingRevoke, setPendingRevoke] = useState<PublicShareEntry | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rotatedShare, setRotatedShare] = useState<{ share: PublicShareEntry; token: string } | null>(null);
  const [copiedRotated, setCopiedRotated] = useState<'url' | 'token' | null>(null);

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery<PublicSharesConfig, Error>({
    queryKey: queryKeys.publicShares,
    queryFn: fetchPublicShares,
    enabled: canEdit,
    retry: false,
  });

  const rotateMutation = useMutation<{ share: PublicShareEntry; token: string }, Error, PublicShareEntry>({
    mutationFn: (share) => rotatePublicShare(share.id),
    onSuccess: (result, share) => {
      setRotatedShare(result);
      setCopiedRotated(null);
      setFeedback(null);
      queryClient.setQueryData<PublicSharesConfig>(queryKeys.publicShares, (prev) =>
        applyRotatedShareToConfig(prev, result.share, share.id),
      );
    },
    onError: (err) => {
      setFeedback({
        kind: 'error',
        text: err.message || 'Failed to rotate public share.',
      });
    },
  });

  const revokeMutation = useMutation<void, Error, PublicShareEntry>({
    mutationFn: (share) => deletePublicShare(share.id),
    onSuccess: async (_, share) => {
      setPendingRevoke(null);
      if (rotatedShare?.share.id === share.id) {
        setRotatedShare(null);
      }
      setFeedback({
        kind: 'success',
        text: `Revoked public share ${share.id} (${share.project}/${share.dashboard}).`,
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.publicShares });
    },
    onError: (err) => {
      setPendingRevoke(null);
      setFeedback({
        kind: 'error',
        text: err.message || 'Failed to revoke public share.',
      });
    },
  });

  const shares = useMemo(() => sortPublicShares(data?.shares ?? []), [data?.shares]);
  const activeCount = useMemo(
    () => shares.filter((share) => getPublicShareStatus(share) === 'active').length,
    [shares],
  );
  const expiredCount = shares.length - activeCount;

  const handleCopyDashboardUrl = async (share: PublicShareEntry) => {
    const path = buildShareDashboardPath(share);
    const url = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(share.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === share.id ? null : prev));
      }, 2000);
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Clipboard access failed. Copy the target dashboard path manually from the Open button.',
      });
    }
  };

  if (!canEdit) {
    return (
      <Card>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5 }}>
            Public Shares
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            View and revoke unauthenticated dashboard share tokens across all projects.
          </Typography>
          <Alert severity="warning">
            <strong>403 — Admin Access Required:</strong> Only site admins can list or revoke public dashboard shares.
          </Alert>
        </CardContent>
      </Card>
    );
  }

  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            alignItems={{ sm: 'center' }}
            justifyContent="space-between"
            sx={{ mb: 2 }}
          >
            <Box>
              <Typography variant="subtitle1" fontWeight={700}>
                Public Shares
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Global inventory of unauthenticated share links. Raw tokens are SHA-256 hashed server-side and are only
                shown once at creation; admins can inspect scope metadata, open the target dashboard, or revoke access.
              </Typography>
            </Box>
            <Button
              variant="outlined"
              size="small"
              startIcon={<Refresh fontSize="small" />}
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-label="Refresh public shares"
              sx={{ flexShrink: 0 }}
            >
              {isFetching ? 'Refreshing...' : 'Refresh'}
            </Button>
          </Stack>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Chip size="small" variant="outlined" label={`Total: ${shares.length}`} />
            <Chip size="small" color="success" variant="outlined" label={`Active: ${activeCount}`} />
            {expiredCount > 0 && (
              <Chip size="small" color="warning" variant="outlined" label={`Expired: ${expiredCount}`} />
            )}
          </Stack>

          {feedback && (
            <Alert severity={feedback.kind} onClose={() => setFeedback(null)} sx={{ mb: 2 }}>
              {feedback.text}
            </Alert>
          )}

          {rotatedShare && (() => {
            const rotatedUrl = buildRotatedShareEmbedUrl(rotatedShare.share, rotatedShare.token);
            const copyRotated = async (kind: 'url' | 'token', text: string) => {
              try {
                await navigator.clipboard.writeText(text);
                setCopiedRotated(kind);
                setTimeout(() => {
                  setCopiedRotated((prev) => (prev === kind ? null : prev));
                }, 2000);
              } catch {
                setFeedback({
                  kind: 'error',
                  text: 'Clipboard access failed. Copy the rotated URL or token manually.',
                });
              }
            };
            return (
              <Alert severity="success" onClose={() => setRotatedShare(null)} sx={{ mb: 2 }}>
                <Stack spacing={1}>
                  <Typography variant="body2">
                    Rotated token for share <strong>{rotatedShare.share.id}</strong> ({rotatedShare.share.project}/
                    {rotatedShare.share.dashboard}). Copy the embed URL or token now — it will not be shown again.
                  </Typography>
                  <TextField
                    label="Rotated Embed URL"
                    size="small"
                    fullWidth
                    value={rotatedUrl}
                    InputProps={{
                      readOnly: true,
                      sx: { fontFamily: 'monospace', fontSize: 12 },
                      endAdornment: (
                        <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                          <Button
                            size="small"
                            startIcon={copiedRotated === 'url' ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />}
                            onClick={() => void copyRotated('url', rotatedUrl)}
                            aria-label="Copy rotated embed URL"
                          >
                            {copiedRotated === 'url' ? 'Copied' : 'Copy URL'}
                          </Button>
                          <Button
                            size="small"
                            startIcon={copiedRotated === 'token' ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />}
                            onClick={() => void copyRotated('token', rotatedShare.token)}
                            aria-label="Copy rotated token"
                          >
                            {copiedRotated === 'token' ? 'Copied' : 'Copy Token'}
                          </Button>
                        </Stack>
                      ),
                    }}
                  />
                </Stack>
              </Alert>
            );
          })()}

          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error.message || 'Failed to load public shares.'}
            </Alert>
          )}

          {isLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
              <CircularProgress size={28} aria-label="Loading public shares" />
            </Box>
          ) : shares.length === 0 ? (
            <Box
              sx={{
                p: 3,
                textAlign: 'center',
                borderRadius: 1.5,
                border: `1px dashed ${theme.palette.surface.borderSubtle}`,
                bgcolor: theme.palette.surface.bgSubtle,
              }}
            >
              <Typography variant="body2" color="text.secondary">
                No public shares have been created yet. Create a share from any dashboard&apos;s Share dialog.
              </Typography>
            </Box>
          ) : (
            <TableContainer
              sx={{
                borderRadius: 1.5,
                border: `1px solid ${theme.palette.surface.borderSubtle}`,
              }}
            >
              <Table size="small" aria-label="Public shares table">
                <TableHead>
                  <TableRow sx={{ bgcolor: theme.palette.surface.bgSubtle }}>
                    <TableCell>Share ID</TableCell>
                    <TableCell>Target</TableCell>
                    <TableCell>Allowed Namespaces</TableCell>
                    <TableCell>Allowed Datasources</TableCell>
                    <TableCell>Created By</TableCell>
                    <TableCell>Created / Expires</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shares.map((share) => {
                    const status = getPublicShareStatus(share);
                    const isRevoking = revokeMutation.isPending && revokeMutation.variables?.id === share.id;
                    const isRotating = rotateMutation.isPending && rotateMutation.variables?.id === share.id;
                    return (
                      <TableRow key={share.id} hover>
                        <TableCell>
                          <Typography variant="caption" fontFamily="monospace" fontWeight={600}>
                            {share.id}
                          </Typography>
                          {share.label && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {share.label}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {share.project} / {share.dashboard}
                          </Typography>
                          {share.panel && (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Panel: ${share.panel}`}
                              sx={{ mt: 0.5 }}
                            />
                          )}
                        </TableCell>
                        <TableCell>
                          {share.allowedNamespaces.length > 0 ? (
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                              {share.allowedNamespaces.map((ns) => (
                                <Chip key={ns} size="small" variant="outlined" label={ns} />
                              ))}
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              —
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          {share.allowedDatasources && share.allowedDatasources.length > 0 ? (
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                              {share.allowedDatasources.map((ds) => (
                                <Chip key={ds} size="small" variant="outlined" label={ds} />
                              ))}
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              All project + global
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{share.createdBy || '—'}</Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="caption" display="block">
                            {formatShareTimestamp(share.createdAt)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" display="block">
                            Expires: {formatShareTimestamp(share.expiresAt)}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            color={status === 'active' ? 'success' : 'warning'}
                            label={status === 'active' ? 'Active' : 'Expired'}
                          />
                        </TableCell>
                        <TableCell align="right">
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                            <Tooltip title={copiedId === share.id ? 'Copied dashboard URL' : 'Copy dashboard URL'}>
                              <IconButton
                                size="small"
                                onClick={() => void handleCopyDashboardUrl(share)}
                                aria-label={`Copy dashboard URL for share ${share.id}`}
                              >
                                <ContentCopy fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Open target dashboard">
                              <IconButton
                                size="small"
                                onClick={() => navigate(buildShareDashboardPath(share))}
                                aria-label={`Open dashboard ${share.project}/${share.dashboard}`}
                              >
                                <OpenInNew fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<Refresh fontSize="small" />}
                              onClick={() => rotateMutation.mutate(share)}
                              disabled={isRotating || isRevoking}
                              aria-label={`Rotate share ${share.id}`}
                            >
                              {isRotating ? 'Rotating...' : 'Rotate'}
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              variant="outlined"
                              startIcon={<DeleteOutline fontSize="small" />}
                              onClick={() => setPendingRevoke(share)}
                              disabled={isRevoking || isRotating}
                              aria-label={`Revoke share ${share.id}`}
                            >
                              Revoke
                            </Button>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(pendingRevoke)}
        onClose={() => {
          if (!revokeMutation.isPending) setPendingRevoke(null);
        }}
        aria-labelledby="revoke-share-dialog-title"
      >
        <DialogTitle id="revoke-share-dialog-title">Revoke Public Share?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Revoking share <strong>{pendingRevoke?.id}</strong> ({pendingRevoke?.project}/
            {pendingRevoke?.dashboard}) will immediately invalidate its token. Any embedded panels or public links using
            this share will receive <code>401 Unauthorized</code>.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => setPendingRevoke(null)}
            disabled={revokeMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              if (pendingRevoke) revokeMutation.mutate(pendingRevoke);
            }}
            disabled={revokeMutation.isPending}
          >
            {revokeMutation.isPending ? 'Revoking...' : 'Revoke Share'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
