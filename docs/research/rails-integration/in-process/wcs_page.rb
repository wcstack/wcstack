# Prototype (docs/rails-integration-study.md §6): draws the lists of a page in the Rails process. Needs `gem "mini_racer"`
# and wcs.js (build.mjs).
#
#   WcsPage.new(bundle:, origin:, files: ->(pathname) { path or nil }, read: ->(path) { File.read(path) })
#          .draw(body_html, request.fullpath)
require "json"
require "mini_racer"

class WcsPage
  # Make it after a fork: V8 does not survive one.
  def initialize(bundle:, origin:, files:, read:)
    @lock = Mutex.new
    @draws = 0
    @js = MiniRacer::Context.new(timeout: 5000)
    @js.attach("host.file", files)
    @js.attach("host.read", read)
    @js.eval("globalThis.ORIGIN = #{origin.to_json}")
    @js.eval(File.read(bundle), filename: "wcs.js")
  end

  def draw(html, path)
    done = @lock.synchronize do
      @js.low_memory_notification if ((@draws += 1) % 60).zero?
      @js.call("start", html, path)
      @js.eval("done")
    end
    raise "the state waits for what this engine does not have (a timer, the network)" unless done
    raise done["error"] if done["error"]
    done["html"]
  end
end
