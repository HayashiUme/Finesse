using Impostor.Api.Plugins;
using Microsoft.Extensions.Logging;

namespace Finesse.Plugin;

[ImpostorPlugin("gg.finesse.dashboard")]
public sealed class FinessePlugin : PluginBase
{
    private readonly ILogger<FinessePlugin> _logger;
    private readonly ReportService _reports;
    private readonly BanService _bans;
    private readonly ChatService _chats;
    private readonly PlayerHistoryService _playerHistory;

    public FinessePlugin(ILogger<FinessePlugin> logger, ReportService reports, BanService bans, ChatService chats, PlayerHistoryService playerHistory)
    {
        _logger = logger;
        _reports = reports;
        _bans = bans;
        _chats = chats;
        _playerHistory = playerHistory;
    }

    public override ValueTask EnableAsync()
    {
        _playerHistory.Enable();
        _chats.Enable();
        _reports.Enable();
        _bans.Enable();
        _logger.LogInformation("Finesse management API is enabled.");
        return ValueTask.CompletedTask;
    }

    public override ValueTask DisableAsync()
    {
        _playerHistory.Disable();
        _chats.Disable();
        _reports.Disable();
        _bans.Disable();
        return ValueTask.CompletedTask;
    }
}
