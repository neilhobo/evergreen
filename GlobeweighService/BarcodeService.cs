using System;
using System.Configuration;
using System.Diagnostics;
using System.ServiceProcess;
using System.Threading;
using System.Threading.Tasks;

namespace GlobeweighService
{
    public partial class BarcodeService : ServiceBase
    {
        private CancellationTokenSource _cts;
        private Task _runTask;

        public BarcodeService()
        {
            InitializeComponent();
            ServiceName = "GlobeweighService";
        }

        protected override void OnStart(string[] args)
        {
            _cts = new CancellationTokenSource();

            try
            {
                _runTask = ServiceHost.RunAsync(_cts.Token);
            }
            catch (Exception ex)
            {
                EventLog.WriteEntry(ServiceName,
                    "Startup failure: " + ex,
                    EventLogEntryType.Error);
                throw;
            }
        }

        protected override void OnStop()
        {
            _cts.Cancel();

            try
            {
                if (_runTask != null && !_runTask.Wait(15000))
                {
                    EventLog.WriteEntry(ServiceName,
                        "Workers did not stop gracefully",
                        EventLogEntryType.Warning);
                }
            }
            catch (Exception ex)
            {
                EventLog.WriteEntry(ServiceName,
                    "Error during stop: " + ex.Message,
                    EventLogEntryType.Error);
            }
            finally
            {
                _cts.Dispose();
            }
        }
    }

    public static class ServiceHost
    {
        public static async Task RunAsync(CancellationToken stoppingToken)
        {
            // Bridge 1 and the relay card read their address from the DB Settings row. After a
            // server reboot this service can start before SQL Server does, so each of them keeps
            // retrying the read in the background (RunWhenSettingsLoad) instead of idling for
            // good; nothing else waits on SQL.
            var endpoint2 = ReadWeighbridge2();
            int httpPort = ReadHttpPort();

            var barcode = new BarcodeWorker();
            var weighbridge2 = new WeighbridgeWorker(endpoint2.Ip, endpoint2.Port, WeighbridgeState.Bridge2, "WB2");
            var http = new WeighbridgeHttpServer(httpPort);
            var print = new PrintWorker();

            var t1 = barcode.RunAsync(stoppingToken);
            var t2 = RunWhenSettingsLoad("WB", WeighbridgeSettingsLoader.LoadAsync,
                e => new WeighbridgeWorker(e.Ip, e.Port, WeighbridgeState.Bridge1, "WB").RunAsync(stoppingToken),
                stoppingToken);
            var t3 = http.RunAsync(stoppingToken);
            var t4 = RunWhenSettingsLoad("RELAY", WeighbridgeSettingsLoader.LoadRelayAsync,
                e => new RelayWorker(e.Ip, e.Port, e.Enabled).RunAsync(stoppingToken),
                stoppingToken);
            var t5 = weighbridge2.RunAsync(stoppingToken);
            var t6 = print.RunAsync(stoppingToken);

            await Task.WhenAll(t1, t2, t3, t4, t5, t6);
        }

        // Reads a worker's settings from the DB, retrying until SQL answers, then runs the worker.
        // A failed read is never treated as "not configured": on 2026-12-20 the box rebooted, the
        // service came up before SQL, and Bridge 1 + the gate/barrier relays sat idle until a
        // manual restart.
        private static async Task RunWhenSettingsLoad<T>(
            string tag, Func<Task<T>> load, Func<T, Task> run, CancellationToken stoppingToken)
        {
            var delay = TimeSpan.FromSeconds(5);
            int attempt = 0;
            while (!stoppingToken.IsCancellationRequested)
            {
                T settings;
                try
                {
                    settings = await load();
                }
                catch (Exception ex)
                {
                    attempt++;
                    // First failure, then every 10th, so an outage doesn't flood the log.
                    if (attempt == 1 || attempt % 10 == 0)
                        LogStartup(tag, $"Failed to load settings from DB (attempt {attempt}), retrying: {ex.Message}");
                    try { await Task.Delay(delay, stoppingToken); } catch (OperationCanceledException) { return; }
                    continue;
                }

                if (attempt > 0) LogStartup(tag, $"Settings loaded from DB after {attempt} failed attempt(s)");
                await run(settings);
                return;
            }
        }

        private static void LogStartup(string tag, string message)
        {
            try
            {
                var line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} [{tag}] {message}";
                Console.WriteLine(line);
                var logPath = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Logs", "Weighbridge.log");
                System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(logPath));
                System.IO.File.AppendAllText(logPath, line + Environment.NewLine);
            }
            catch { }
        }

        // Second weighbridge Moxa comes from App.config ("Weighbridge2" = ip[:port]) rather
        // than the DB Settings row, which only has columns for one bridge. Unset → worker idles.
        private static WeighbridgeEndpoint ReadWeighbridge2()
        {
            var raw = ConfigurationManager.AppSettings["Weighbridge2"];
            if (string.IsNullOrWhiteSpace(raw)) return new WeighbridgeEndpoint { Ip = null, Port = 0 };

            var ip = raw.Trim();
            int port = 4001;
            var colon = ip.LastIndexOf(':');
            if (colon > 0)
            {
                int.TryParse(ip.Substring(colon + 1), out port);
                ip = ip.Substring(0, colon);
            }
            return new WeighbridgeEndpoint { Ip = ip, Port = port };
        }

        private static int ReadHttpPort()
        {
            int port;
            var raw = ConfigurationManager.AppSettings["WeighbridgeListenPort"];
            if (int.TryParse(raw, out port) && port > 0 && port < 65536) return port;
            return 8765;
        }
    }
}
