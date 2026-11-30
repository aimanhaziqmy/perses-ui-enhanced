import type { GlobalSecretResource, SecretResource, SecretSpec } from '@perses-dev/client';

import { apiDelete, apiGetJson, apiSendJson } from '@/lib/api/http';

export const MASKED_SECRET_VALUE = '<secret>';

export function isMaskedSecretValue(value: string | undefined): boolean {
  return value === MASKED_SECRET_VALUE;
}

export function sanitizeSecretInput(value: string | undefined): string {
  if (!value || isMaskedSecretValue(value)) return '';
  return value;
}

export interface SecretFormInput {
  basicAuthUsername: string;
  basicAuthPassword: string;
  basicAuthPasswordFile: string;
  authType: string;
  authCredentials: string;
  authCredentialsFile: string;
  tlsCa: string;
  tlsCert: string;
  tlsKey: string;
  tlsCaFile: string;
  tlsCertFile: string;
  tlsKeyFile: string;
  tlsServerName: string;
  tlsInsecureSkipVerify: boolean;
}

export const EMPTY_SECRET_FORM_INPUT: SecretFormInput = {
  basicAuthUsername: '',
  basicAuthPassword: '',
  basicAuthPasswordFile: '',
  authType: '',
  authCredentials: '',
  authCredentialsFile: '',
  tlsCa: '',
  tlsCert: '',
  tlsKey: '',
  tlsCaFile: '',
  tlsCertFile: '',
  tlsKeyFile: '',
  tlsServerName: '',
  tlsInsecureSkipVerify: false,
};

export function secretSpecToFormInput(spec?: SecretSpec): SecretFormInput {
  if (!spec) return { ...EMPTY_SECRET_FORM_INPUT };
  return {
    basicAuthUsername: sanitizeSecretInput(spec.basicAuth?.username),
    // Never pre-fill masked password on edit
    basicAuthPassword: '',
    basicAuthPasswordFile: sanitizeSecretInput(spec.basicAuth?.passwordFile),
    authType: sanitizeSecretInput(spec.authorization?.type),
    // Never pre-fill masked credentials on edit
    authCredentials: '',
    authCredentialsFile: sanitizeSecretInput(spec.authorization?.credentialsFile),
    // Never pre-fill masked TLS certs/keys on edit
    tlsCa: '',
    tlsCert: '',
    tlsKey: '',
    tlsCaFile: sanitizeSecretInput(spec.tlsConfig?.caFile),
    tlsCertFile: sanitizeSecretInput(spec.tlsConfig?.certFile),
    tlsKeyFile: sanitizeSecretInput(spec.tlsConfig?.keyFile),
    tlsServerName: sanitizeSecretInput(spec.tlsConfig?.serverName),
    tlsInsecureSkipVerify: Boolean(spec.tlsConfig?.insecureSkipVerify),
  };
}

function nonEmptyUnmasked(value: string | undefined): string | undefined {
  const trimmed = (value ?? '').trim();
  if (!trimmed || isMaskedSecretValue(trimmed)) return undefined;
  return trimmed;
}

export function buildSecretSpec(form: SecretFormInput): SecretSpec {
  const spec: SecretSpec = {};

  const username = nonEmptyUnmasked(form.basicAuthUsername);
  const password = nonEmptyUnmasked(form.basicAuthPassword);
  const passwordFile = nonEmptyUnmasked(form.basicAuthPasswordFile);
  if (username || password || passwordFile) {
    spec.basicAuth = {
      username: username ?? '',
      ...(password ? { password } : {}),
      ...(passwordFile ? { passwordFile } : {}),
    };
  }

  const authType = nonEmptyUnmasked(form.authType);
  const credentials = nonEmptyUnmasked(form.authCredentials);
  const credentialsFile = nonEmptyUnmasked(form.authCredentialsFile);
  if (authType || credentials || credentialsFile) {
    spec.authorization = {
      ...(authType ? { type: authType } : {}),
      ...(credentials ? { credentials } : {}),
      ...(credentialsFile ? { credentialsFile } : {}),
    };
  }

  const ca = nonEmptyUnmasked(form.tlsCa);
  const cert = nonEmptyUnmasked(form.tlsCert);
  const key = nonEmptyUnmasked(form.tlsKey);
  const caFile = nonEmptyUnmasked(form.tlsCaFile);
  const certFile = nonEmptyUnmasked(form.tlsCertFile);
  const keyFile = nonEmptyUnmasked(form.tlsKeyFile);
  const serverName = nonEmptyUnmasked(form.tlsServerName);
  if (ca || cert || key || caFile || certFile || keyFile || serverName || form.tlsInsecureSkipVerify) {
    spec.tlsConfig = {
      ...(ca ? { ca } : {}),
      ...(cert ? { cert } : {}),
      ...(key ? { key } : {}),
      ...(caFile ? { caFile } : {}),
      ...(certFile ? { certFile } : {}),
      ...(keyFile ? { keyFile } : {}),
      ...(serverName ? { serverName } : {}),
      ...(form.tlsInsecureSkipVerify ? { insecureSkipVerify: true } : {}),
    };
  }

  return spec;
}

export function fetchGlobalSecrets(): Promise<GlobalSecretResource[]> {
  return apiGetJson<GlobalSecretResource[]>('/api/v1/globalsecrets');
}

export function createGlobalSecret(secret: GlobalSecretResource): Promise<GlobalSecretResource> {
  return apiSendJson<GlobalSecretResource>('/api/v1/globalsecrets', 'POST', secret);
}

export function updateGlobalSecret(secret: GlobalSecretResource): Promise<GlobalSecretResource> {
  return apiSendJson<GlobalSecretResource>(
    `/api/v1/globalsecrets/${encodeURIComponent(secret.metadata.name)}`,
    'PUT',
    secret,
  );
}

export function deleteGlobalSecret(name: string): Promise<void> {
  return apiDelete(`/api/v1/globalsecrets/${encodeURIComponent(name)}`);
}

export function fetchProjectSecrets(project: string): Promise<SecretResource[]> {
  return apiGetJson<SecretResource[]>(`/api/v1/projects/${encodeURIComponent(project)}/secrets`);
}

export function createProjectSecret(project: string, secret: SecretResource): Promise<SecretResource> {
  return apiSendJson<SecretResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/secrets`,
    'POST',
    secret,
  );
}

export function updateProjectSecret(project: string, secret: SecretResource): Promise<SecretResource> {
  return apiSendJson<SecretResource>(
    `/api/v1/projects/${encodeURIComponent(project)}/secrets/${encodeURIComponent(secret.metadata.name)}`,
    'PUT',
    secret,
  );
}

export function deleteProjectSecret(project: string, name: string): Promise<void> {
  return apiDelete(
    `/api/v1/projects/${encodeURIComponent(project)}/secrets/${encodeURIComponent(name)}`,
  );
}
