# frozen_string_literal: true

# OpenLMS local runtime tuning (auto-evaluated by config/environments/development.rb).
# Keeps fast lazy boot (eager_load = false) and Bootsnap while disabling per-request
# file-stat reloading, Server-Timing, Sentry, and Redis rate-limiting middleware.
# Set OPENLMS_RELOAD=1 while editing Ruby files live.

unless ENV["OPENLMS_RELOAD"] == "1"
  config.cache_classes = true
  config.enable_reloading = false
  config.action_controller.perform_caching = true
  config.consider_all_requests_local = ENV["OPENLMS_DEBUG"] == "1"
  config.server_timing = false
  config.active_support.deprecation = :silence
  config.action_mailer.raise_delivery_errors = false
  config.public_file_server.headers = { "Cache-Control" => "public, max-age=86400" }
end

if ENV["USE_OPTIMIZED_JS"].nil? && Rails.public_path.join("dist/webpack-production").directory?
  ENV["USE_OPTIMIZED_JS"] = "true"
end

%w[
  RequestThrottle
  SentryTraceScrubber
  Sentry::Rails::CaptureExceptions
  Sentry::Rails::RescuedExceptionInterceptor
].each do |middleware_name|
  klass = middleware_name.safe_constantize
  config.middleware.delete(klass) if klass
end
