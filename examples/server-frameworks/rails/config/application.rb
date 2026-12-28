require_relative "boot"

require "rails"
require "active_model/railtie"
require "action_controller/railtie"
require "action_view/railtie"

Bundler.require(*Rails.groups)

module Shop
  class Application < Rails::Application
    config.load_defaults 8.1
    config.eager_load = Rails.env.production?
    # A visitor's orders are in the session, and the session in an encrypted cookie: the example needs no database.
  end
end
