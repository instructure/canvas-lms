# frozen_string_literal: true

# OpenLMS: make sure the local learner account has a friendly name and an API
# token the desktop app can use to sign in automatically
# (GET /login/session_token turns an API token into a browser session).
#
#   bin/rails runner script/openlms/ensure_tokens.rb
#
# Tokens are written to $OPENLMS_HOME/tokens/<name>.token (mode 0600). The
# plaintext token only exists at creation time, so if the file is lost a new
# token is issued and the old one is deleted.

home = ENV.fetch("OPENLMS_HOME")
token_dir = File.join(home, "tokens")
FileUtils.mkdir_p(token_dir, mode: 0o700)

email = ENV.fetch("OPENLMS_ADMIN_EMAIL", "you@openlms.local")
pseudonym = Pseudonym.active.find_by(unique_id: email)
abort "[openlms] no login for #{email}; run script/openlms/setup db first" unless pseudonym
user = pseudonym.user

display_name = ENV["OPENLMS_USER_NAME"].presence
if display_name && user.name != display_name
  user.update!(name: display_name, short_name: display_name.split.first, sortable_name: nil)
end

# Pin the UI language to the Mac's language. Without this Canvas guesses from
# Accept-Language, and non-browser clients (Node's fetch sends "*") can make it
# pick the alphabetically first locale.
wanted = ENV["OPENLMS_LOCALE"].presence || "en"
locale = [wanted, wanted.tr("_", "-"), wanted.split(/[-_]/).first].find { |l| I18n.locale_available?(l) } || "en"
user.update!(locale:, browser_locale: locale) if user.locale != locale || user.browser_locale != locale
root = Account.default
root.update!(default_locale: locale) if root.default_locale.blank?

def ensure_token(user, name, purpose, token_dir, root_account: nil)
  path = File.join(token_dir, "#{name}.token")
  if File.exist?(path)
    plain = File.read(path).strip
    existing = AccessToken.authenticate(plain)
    if existing && existing.user_id == user.id && (root_account.nil? || existing.root_account_id == root_account.id)
      return plain
    end
  end

  user.access_tokens.where(purpose:).find_each(&:destroy)
  attrs = { purpose:, developer_key: DeveloperKey.default, workflow_state: "active" }
  attrs[:root_account] = root_account if root_account
  token = user.access_tokens.build(attrs)
  token.generate_token
  token.save!
  File.write(path, token.full_token)
  File.chmod(0o600, path)
  puts "[openlms] issued #{name} token for #{user.name}"
  token.full_token
end

ensure_token(user, "desktop", "OpenLMS Desktop", token_dir)
ensure_token(user, "faculty", "OpenLMS Faculty MCP", token_dir, root_account: root)
puts "[openlms] tokens ready in #{token_dir}"
