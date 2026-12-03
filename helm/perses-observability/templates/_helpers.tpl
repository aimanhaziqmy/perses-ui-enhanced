{{/*
Expand the name of the chart.
*/}}
{{- define "perses-observability.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "perses-observability.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "perses-observability.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "perses-observability.selectorLabels" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: perses-observability
{{- end }}

{{/*
Selector labels
*/}}
{{- define "perses-observability.selectorLabels" -}}
app.kubernetes.io/name: {{ include "perses-observability.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Service name for Perses backend
*/}}
{{- define "perses-observability.perses.serviceName" -}}
{{- if and .Values.perses .Values.perses.fullnameOverride -}}
{{- .Values.perses.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if .Values.fullnameOverride -}}
{{- printf "%s-perses" .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-perses" .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end }}

{{/*
Service name for VictoriaMetrics server
*/}}
{{- define "perses-observability.victoriaMetrics.serviceName" -}}
{{- if and .Values.victoriaMetrics .Values.victoriaMetrics.server .Values.victoriaMetrics.server.fullnameOverride -}}
{{- .Values.victoriaMetrics.server.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if and .Values.victoriaMetrics .Values.victoriaMetrics.fullnameOverride -}}
{{- .Values.victoriaMetrics.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if .Values.fullnameOverride -}}
{{- printf "%s-victoria-metrics" .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "victoria-metrics" -}}
{{- end -}}
{{- end }}

{{/*
Service name for VictoriaLogs single server
*/}}
{{- define "perses-observability.victoriaLogs.serviceName" -}}
{{- if and .Values.victoriaLogs .Values.victoriaLogs.fullnameOverride -}}
{{- .Values.victoriaLogs.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if .Values.fullnameOverride -}}
{{- printf "%s-victoria-logs" .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "vl-victoria-logs-single-server" -}}
{{- end -}}
{{- end }}

{{/*
Service name for vmauth proxy
*/}}
{{- define "perses-observability.vmauth.serviceName" -}}
{{- if and .Values.vmauth .Values.vmauth.fullnameOverride -}}
{{- .Values.vmauth.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if .Values.fullnameOverride -}}
{{- printf "%s-vmauth" .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "vmauth-victoria-metrics-auth" -}}
{{- end -}}
{{- end }}

{{/*
Fail-closed security guard rejecting default changeme* secrets and placeholder keys
unless security.allowInsecureDefaults is explicitly enabled.
*/}}
{{- define "perses-observability.validateSecurityDefaults" -}}
{{- if not (and .Values.security .Values.security.allowInsecureDefaults) -}}
  {{- if .Values.subcharts.persesEnabled -}}
    {{- if not .Values.persesAuth.existingSecret -}}
      {{- $encKey := default "" .Values.persesAuth.encryptionKey -}}
      {{- if or (empty $encKey) (contains "changeme" (lower $encKey)) (eq $encKey "ChangeMePersesAES256SecretKey32B") -}}
        {{- fail "SECURITY ERROR: persesAuth.encryptionKey uses an insecure default. Override it with a random 32-byte key (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
      {{- $oidcSec := default "" .Values.persesAuth.oidcClientSecret -}}
      {{- if contains "changeme" (lower $oidcSec) -}}
        {{- fail "SECURITY ERROR: persesAuth.oidcClientSecret uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
    {{- end -}}
    {{- if .Values.persesProvisioning.bootstrapUsers -}}
      {{- $adminPw := default "" .Values.persesAuth.nativeAdminPassword -}}
      {{- if or (empty $adminPw) (contains "changeme" (lower $adminPw)) -}}
        {{- fail "SECURITY ERROR: persesAuth.nativeAdminPassword uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
    {{- end -}}
    {{- if and .Values.observabilityUi.enabled (not .Values.persesAuth.bffExistingSecret) -}}
      {{- $bffPw := default "" .Values.persesAuth.bffReaderPassword -}}
      {{- if or (empty $bffPw) (contains "changeme" (lower $bffPw)) -}}
        {{- fail "SECURITY ERROR: persesAuth.bffReaderPassword uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
    {{- end -}}
  {{- end -}}
  {{- if .Values.vmauth.enabled -}}
    {{- if not .Values.vmauth.existingSecret -}}
      {{- $vmAdminPw := default "" .Values.vmauth.adminPassword -}}
      {{- if or (empty $vmAdminPw) (contains "changeme" (lower $vmAdminPw)) -}}
        {{- fail "SECURITY ERROR: vmauth.adminPassword uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
      {{- $vmPersesPw := default "" .Values.vmauth.persesPassword -}}
      {{- if or (empty $vmPersesPw) (contains "changeme" (lower $vmPersesPw)) -}}
        {{- fail "SECURITY ERROR: vmauth.persesPassword uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
      {{- $vmFlagsKey := default "" .Values.vmauth.flagsAuthKey -}}
      {{- if or (empty $vmFlagsKey) (contains "changeme" (lower $vmFlagsKey)) -}}
        {{- fail "SECURITY ERROR: vmauth.flagsAuthKey uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
      {{- end -}}
    {{- end -}}
  {{- end -}}
  {{- if .Values.oauth2Proxy.enabled -}}
    {{- $oClient := default "" .Values.oauth2Proxy.clientSecret -}}
    {{- if or (empty $oClient) (contains "changeme" (lower $oClient)) -}}
      {{- fail "SECURITY ERROR: oauth2Proxy.clientSecret uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
    {{- end -}}
    {{- $oCookie := default "" .Values.oauth2Proxy.cookieSecret -}}
    {{- if or (empty $oCookie) (contains "changeme" (lower $oCookie)) (eq $oCookie "0123456789abcdef0123456789abcdef") -}}
      {{- fail "SECURITY ERROR: oauth2Proxy.cookieSecret uses an insecure default. Override it (or set security.allowInsecureDefaults=true for local dev)." -}}
    {{- end -}}
  {{- end -}}
{{- end -}}
{{- end }}

