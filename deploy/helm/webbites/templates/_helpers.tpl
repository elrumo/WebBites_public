{{/* Names ------------------------------------------------------------------------------------- */}}

{{- define "webbites.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "webbites.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* A component's name: (dict "ctx" $ "component" "api") */}}
{{- define "webbites.component" -}}
{{- printf "%s-%s" (include "webbites.fullname" .ctx) .component -}}
{{- end -}}

{{- define "webbites.secretName" -}}
{{- default (printf "%s-secrets" (include "webbites.fullname" .)) .Values.existingSecret -}}
{{- end -}}

{{- define "webbites.settingsSecretName" -}}
{{- default (printf "%s-settings" (include "webbites.fullname" .)) .Values.existingSettingsSecret -}}
{{- end -}}

{{/* Labels ------------------------------------------------------------------------------------ */}}

{{- define "webbites.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "webbites.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ include "webbites.tag" . | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: webbites
{{- end -}}

{{/* (dict "ctx" $ "component" "api") */}}
{{- define "webbites.selectorLabels" -}}
app.kubernetes.io/name: {{ include "webbites.name" .ctx }}
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "webbites.componentLabels" -}}
{{ include "webbites.labels" .ctx }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{/* Values ------------------------------------------------------------------------------------ */}}

{{- define "webbites.tag" -}}
{{- default .Chart.AppVersion .Values.image.tag -}}
{{- end -}}

{{/* A WebBites image: (dict "ctx" $ "repo" .Values.web.image) */}}
{{- define "webbites.image" -}}
{{- printf "%s:%s" .repo (include "webbites.tag" .ctx) -}}
{{- end -}}

{{/* publicUrl, checked: an http(s) address without a trailing slash. */}}
{{- define "webbites.publicUrl" -}}
{{- $url := required "Set publicUrl, the address people type (https://bookmarks.example.com)." .Values.publicUrl -}}
{{- if not (regexMatch "^https?://[^/]+$" $url) -}}
{{- fail (printf "publicUrl must look like https://bookmarks.example.com: http(s), a host, no path and no trailing slash (got %q)." $url) -}}
{{- end -}}
{{- $url -}}
{{- end -}}

{{- define "webbites.host" -}}
{{- default (urlParse (include "webbites.publicUrl" .)).hostname .Values.ingress.host -}}
{{- end -}}

{{/* Where the services reach each other, inside the cluster. */}}
{{- define "webbites.apiUrl" -}}http://{{ include "webbites.component" (dict "ctx" . "component" "api") }}:3000/{{- end -}}
{{- define "webbites.parseUrl" -}}http://{{ include "webbites.component" (dict "ctx" . "component" "parse") }}:1337/parse{{- end -}}
{{- define "webbites.rustfsUrl" -}}http://{{ include "webbites.component" (dict "ctx" . "component" "rustfs") }}:9000{{- end -}}

{{/* An environment variable from the generated (or your own) Secret: (dict "ctx" $ "name" "X" "key" "Y") */}}
{{- define "webbites.secretEnv" -}}
- name: {{ .name }}
  valueFrom:
    secretKeyRef:
      name: {{ include "webbites.secretName" .ctx }}
      key: {{ default .name .key }}
{{- end -}}

{{/* An optional setting from settingsSecrets: (dict "ctx" $ "name" "SMTP_PASS") */}}
{{- define "webbites.settingEnv" -}}
- name: {{ .name }}
  valueFrom:
    secretKeyRef:
      name: {{ include "webbites.settingsSecretName" .ctx }}
      key: {{ .name }}
      optional: true
{{- end -}}

{{/* Files: the bundled RustFS, or whatever S3 settings you gave. (dict "ctx" $ "secrets" true) */}}
{{- define "webbites.storageEnv" -}}
{{- $ctx := .ctx -}}
{{- if $ctx.Values.rustfs.enabled }}
- name: FILES_DRIVER
  value: s3
- name: S3_BUCKET
  value: {{ $ctx.Values.rustfs.bucket | quote }}
- name: S3_ENDPOINT_URL
  value: {{ include "webbites.rustfsUrl" $ctx | quote }}
- name: S3_REGION
  value: us-east-1
- name: S3_PUBLIC_URL
  value: {{ printf "%s/s3" (include "webbites.publicUrl" $ctx) | quote }}
{{- if .secrets }}
{{ include "webbites.secretEnv" (dict "ctx" $ctx "name" "S3_ACCESS_KEY" "key" "RUSTFS_ACCESS_KEY") }}
{{ include "webbites.secretEnv" (dict "ctx" $ctx "name" "S3_SECRET_KEY" "key" "RUSTFS_SECRET_KEY") }}
{{- end }}
{{- else if .secrets }}
{{ include "webbites.settingEnv" (dict "ctx" $ctx "name" "S3_ACCESS_KEY") }}
{{ include "webbites.settingEnv" (dict "ctx" $ctx "name" "S3_SECRET_KEY") }}
{{- end }}
{{- end -}}

{{/* Parse's DATABASE_URI: the bundled MongoDB, or yours. */}}
{{- define "webbites.databaseEnv" -}}
{{- if .Values.mongodb.enabled }}
{{ include "webbites.secretEnv" (dict "ctx" . "name" "MONGO_PASSWORD") }}
- name: DATABASE_URI
  value: {{ printf "mongodb://webbites:$(MONGO_PASSWORD)@%s:27017/parse?authSource=admin" (include "webbites.component" (dict "ctx" . "component" "mongodb")) | quote }}
{{- else }}
{{- if not (or .Values.externalMongodb.uri .Values.externalMongodb.existingSecret) }}
{{- fail "mongodb.enabled is false: set externalMongodb.uri or externalMongodb.existingSecret." }}
{{- end }}
- name: DATABASE_URI
  valueFrom:
    secretKeyRef:
      {{- if .Values.externalMongodb.existingSecret }}
      name: {{ .Values.externalMongodb.existingSecret }}
      key: {{ .Values.externalMongodb.existingSecretKey }}
      {{- else }}
      name: {{ include "webbites.fullname" . }}-external
      key: uri
      {{- end }}
{{- end }}
{{- end -}}

{{/* The api's REDIS_URL: the bundled Redis, or yours. */}}
{{- define "webbites.redisEnv" -}}
{{- if .Values.redis.enabled }}
- name: REDIS_URL
  value: {{ printf "redis://%s:6379" (include "webbites.component" (dict "ctx" . "component" "redis")) | quote }}
{{- else }}
{{- if not (or .Values.externalRedis.url .Values.externalRedis.existingSecret) }}
{{- fail "redis.enabled is false: set externalRedis.url or externalRedis.existingSecret." }}
{{- end }}
- name: REDIS_URL
  valueFrom:
    secretKeyRef:
      {{- if .Values.externalRedis.existingSecret }}
      name: {{ .Values.externalRedis.existingSecret }}
      key: {{ .Values.externalRedis.existingSecretKey }}
      {{- else }}
      name: {{ include "webbites.fullname" . }}-external
      key: url
      {{- end }}
{{- end }}
{{- end -}}

{{/* Scheduling and restart-on-change bits every pod shares: (dict "ctx" $ "v" .Values.api) */}}
{{- define "webbites.podScheduling" -}}
{{- with .ctx.Values.imagePullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .v.affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* Restart web, api and parse when their settings change. */}}
{{- define "webbites.configChecksums" -}}
checksum/config: {{ toJson .Values.config | sha256sum }}
checksum/settings: {{ toJson .Values.settingsSecrets | sha256sum }}
{{- end -}}

{{- define "webbites.containerSecurity" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* The same for the database images. Their entry scripts start as root, hand the data folder to the
     database's own user and switch to it, so they keep the few capabilities that takes. */}}
{{- define "webbites.datastoreSecurity" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: ["ALL"]
  add: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"]
{{- end -}}

{{/* A PersistentVolumeClaim template for a StatefulSet: (dict "name" "data" "p" .Values.mongodb.persistence) */}}
{{- define "webbites.volumeClaim" -}}
- metadata:
    name: {{ .name }}
  spec:
    accessModes: ["ReadWriteOnce"]
    {{- with .p.storageClass }}
    storageClassName: {{ . | quote }}
    {{- end }}
    resources:
      requests:
        storage: {{ .p.size }}
{{- end -}}
