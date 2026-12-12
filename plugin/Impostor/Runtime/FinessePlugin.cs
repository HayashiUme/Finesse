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

    public FinessePlugin(ILogger<FinessePlugin> logger, ReportService reports, BanService bans, ChatService chats)
    {
        _logger = logger;
        _reports = reports;
        _bans = bans;
        _chats = chats;
    }

    public override ValueTask EnableAsync()
    {
        _chats.Enable();
        _reports.Enable();
        _bans.Enable();
        _logger.LogInformation("Finesse management API is enabled.");
        return ValueTask.CompletedTask;
    }

    public override ValueTask DisableAsync()
    {
        _chats.Disable();
        _reports.Disable();
        _bans.Disable();
        return ValueTask.CompletedTask;
    }
}
