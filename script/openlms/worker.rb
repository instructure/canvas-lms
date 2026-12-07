# frozen_string_literal: true

# OpenLMS: single-process, non-forking Delayed::Worker.
#
# Replaces `script/delayed_job run` (Delayed::Pool), which forked multiple
# processes, doubled Ruby RAM (~484 MB idle), and triggered macOS libpq
# GSSAPI segfaults across fork().
#
# Usage:
#   bundle exec rails runner script/openlms/worker.rb [--idle-timeout 120]

require "fileutils"
require "optparse"

idle_timeout = nil
queue = "canvas_queue"

OptionParser.new do |opts|
  opts.on("--idle-timeout SECONDS", Integer, "Exit after N idle seconds (0 = stay running)") { |n| idle_timeout = n }
  opts.on("--queue NAME", String, "Queue name (default: canvas_queue)") { |q| queue = q }
end.parse!(ARGV)

home = ENV.fetch("OPENLMS_HOME")
FileUtils.mkdir_p(home)
lock_path = File.join(home, "jobs.lock")
pid_path = File.join(home, "jobs.pid")

# rubocop:disable Style/FileOpen
lock_file = File.open(lock_path, File::RDWR | File::CREAT, 0o600)
# rubocop:enable Style/FileOpen
unless lock_file.flock(File::LOCK_EX | File::LOCK_NB)
  exit 0
end

File.write(pid_path, "#{Process.pid}\n")

stop_requested = false
%w[INT TERM QUIT].each do |sig|
  Signal.trap(sig) { stop_requested = true }
end

worker = Delayed::Worker.new(queue:)
work_queue = worker.work_queue
work_queue.init
worker_name = "openlms:#{Process.pid}"

# Clear any stale locks left from an unclean shutdown and remove obsolete periodic jobs.
Delayed::Job.where(locked_by: worker_name).update_all(locked_by: nil, locked_at: nil)
Delayed::Job.where("tag LIKE 'periodic:%'").delete_all

last_work_at = Process.clock_gettime(Process::CLOCK_MONOTONIC)
sleep_delay = 2.0

begin
  until stop_requested
    job = work_queue.get_and_lock_next_available(worker_name, worker.config)
    if job
      last_work_at = Process.clock_gettime(Process::CLOCK_MONOTONIC)
      worker.configure_for_job(job) { worker.perform(job) }
    else
      if idle_timeout&.positive?
        idle_for = Process.clock_gettime(Process::CLOCK_MONOTONIC) - last_work_at
        break if idle_for >= idle_timeout
      end
      # rubocop:disable Lint/NoSleep
      sleep(sleep_delay) unless stop_requested
      # rubocop:enable Lint/NoSleep
    end
  end
ensure
  [
    -> { work_queue.close },
    -> { Delayed::Job.clear_locks!(worker_name) },
    -> { File.delete(pid_path) if File.exist?(pid_path) && File.read(pid_path).strip == Process.pid.to_s },
    -> { lock_file.flock(File::LOCK_UN) },
    -> { lock_file.close }
  ].each do |cleanup|
    cleanup.call
  rescue
    nil
  end
end
