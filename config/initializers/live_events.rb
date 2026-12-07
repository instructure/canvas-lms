# frozen_string_literal: true

# OpenLMS is single-user and offline-first: Live Events (AWS Kinesis) are disabled.
Rails.configuration.to_prepare do
  LiveEvents.logger = Rails.logger
  LiveEvents.settings = -> { {} }
end
