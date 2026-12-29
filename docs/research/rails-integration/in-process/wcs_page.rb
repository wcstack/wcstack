# Draws the lists of a page in the Rails process, with @wcstack/server-lite's dist/embedded.js. Needs `gem "mini_racer"`.
#
#   PAGE = WcsPage.new("lib/embedded.js")
#   PAGE.draw(body_html, url: request.original_url, files: { "/assets/quote.js" => File.read(…) }, slots: { saved: @quote.as_json })
require "json"
require "mini_racer"

class WcsPage
  # `error`: why it was not drawn; `html` is then the page for the browser to draw
  Page = Struct.new(:html, :error, :warnings)

  # Make it after a fork: V8 does not survive one.
  def initialize(bundle)
    @lock = Mutex.new
    @js = MiniRacer::Context.new(timeout: 5000)
    @js.eval(File.read(bundle, encoding: "UTF-8"), filename: "embedded.js")
  end

  def draw(html, url:, files: {}, slots: {})
    @lock.synchronize do
      @js.call("WcsServerLite.start", html, { url:, files:, slots: }.to_json)
      done, *page = @js.eval("[WcsServerLite.done, WcsServerLite.html, WcsServerLite.error, WcsServerLite.warnings]")
      raise "the state waits for what never comes" unless done
      Page.new(*page)
    end
  end
end

# In a controller, after the page is rendered (docs/rails-integration-study.md §6). ERB writes `wcs_slot :saved, data`
# where the data goes:
#
#   def wcs_slot(name, value)            # a helper
#     controller.instance_eval { (@wcs_slots ||= {})[name] = value }
#     raw "%%#{name}%%"
#   end
#
#   after_action only: :show do
#     before, body, after = response.body.partition(%r{(?<=<body>).*(?=</body>)}m)
#     page = PAGE.draw(body, url: request.original_url, slots: @wcs_slots,
#                      files: { helpers.asset_path("quote.js") => Rails.root.join("app/javascript/quote.js").read })
#     logger.warn page.error if page.error.present?
#     response.body = before + page.html + after
#   end
