# frozen_string_literal: true

# OpenLMS does not include WebConferences (BigBlueButton / Wimba).
module CalendarConferencesHelper
  # rubocop:disable Naming/PredicateMethod
  def authorize_user_for_conference(*_args) = true
  # rubocop:enable Naming/PredicateMethod
  def find_or_initialize_conference(*_args) = nil
  def add_conference_types_to_js_env(*_args) = nil
end
