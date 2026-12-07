# frozen_string_literal: true

# OpenLMS does not use Canvas Career / Horizon institutional mode.
module HorizonMode
  extend ActiveSupport::Concern

  class_methods do
    def allow_public_horizon_access(*_actions); end
  end

  def load_canvas_career; end

  private

  def force_academic? = true
  def add_career_params = yield
  def should_add_horizon_params? = false
  def public_horizon_course? = false
  def remove_horizon_params(url) = url
end
