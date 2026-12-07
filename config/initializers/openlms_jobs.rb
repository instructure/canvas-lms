# frozen_string_literal: true

# OpenLMS: spawn the single-process background job worker on demand whenever a
# Delayed::Job is enqueued, instead of keeping a 480 MB idle Delayed::Pool alive.
# The worker acquires $OPENLMS_HOME/jobs.lock and exits cleanly after 120s idle.

if ENV["OPENLMS_ON_DEMAND_JOBS"] == "1" && ENV["OPENLMS_HOME"].present?
  module OpenLmsOnDemandJobs
    LOCK_MUTEX = Mutex.new
    IDLE_TIMEOUT_SECONDS = ENV.fetch("OPENLMS_JOBS_IDLE_TIMEOUT", "120")

    def self.ensure_worker_running!
      return if ENV["RUNNING_AS_DAEMON"] == "true"

      LOCK_MUTEX.synchronize do
        home = ENV.fetch("OPENLMS_HOME")
        lock_path = File.join(home, "jobs.lock")
        log_path = File.join(home, "logs", "jobs.log")
        FileUtils.mkdir_p(File.dirname(log_path))

        # Fast non-blocking check: if the lock is held, a worker is already running.
        File.open(lock_path, File::RDWR | File::CREAT, 0o600) do |f|
          return unless f.flock(File::LOCK_EX | File::LOCK_NB)

          f.flock(File::LOCK_UN)
        end

        runner = Rails.root.join("script/openlms/run").to_s
        pid = Process.spawn(
          runner,
          "jobs",
          "--idle-timeout",
          IDLE_TIMEOUT_SECONDS,
          chdir: Rails.root.to_s,
          pgroup: true,
          in: File::NULL,
          out: [log_path, "a"],
          err: [log_path, "a"]
        )
        Process.detach(pid)
      end
    rescue => e
      Rails.logger.warn("[openlms] failed to launch on-demand job worker: #{e.message}")
    end
  end

  Rails.configuration.to_prepare do
    unless Delayed::Backend::ActiveRecord::Job.included_modules.include?(OpenLmsOnDemandJobs)
      Delayed::Backend::ActiveRecord::Job.after_commit(on: :create) do
        OpenLmsOnDemandJobs.ensure_worker_running!
      end
    end
  end

  Rails.application.config.after_initialize do
    # Remove stale periodic institutional jobs and wake worker if real jobs are waiting.
    Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        Delayed::Job.where("tag LIKE 'periodic:%'").delete_all
        OpenLmsOnDemandJobs.ensure_worker_running! if Delayed::Job.where(failed_at: nil).exists?
      end
    rescue => e
      Rails.logger.debug { "[openlms] startup job check skipped: #{e.message}" }
    end
  end
end
