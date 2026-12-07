# frozen_string_literal: true

# OpenLMS runs as a single-user local Mac app: Canvas's institutional multi-tenant
# periodic cron jobs (SAML/OIDC/LDAP cert refresh, SIS batch cleanup, Account reports,
# LiveEvents heartbeats, incoming/bounce mail processors, observer alerts, homeroom
# sync, sharded partitioners, etc.) are intentionally disabled.
