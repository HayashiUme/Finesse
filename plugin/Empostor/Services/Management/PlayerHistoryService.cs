using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading.Channels;
using Empostor.Api.Events;
using Empostor.Api.Events.Client;
using Empostor.Api.Events.Managers;
using Empostor.Api.Events.Player;
using Empostor.Api.Innersloth;
using Empostor.Api.Net;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Finesse.Plugin;

public sealed record PlayerActivityDto(DateTimeOffset Timestamp, string EventType, int ClientId, string Name,
    string? FriendCode, string? Address, string? Version, string? Platform, string? Language, string? GameCode,
    string ConnectionId = "", string Identity = "");
public sealed record HistoricalPlayerDto(string Identity, string Name, string? FriendCode, string? Address,
    string? Version, string? Platform, string? Language, DateTimeOffset FirstSeenAt, DateTimeOffset LastConnectedAt, int Connections, string[] Addresses, string[] Names, string[]? Rooms = null);
public sealed record PlayerActivityPageDto(PlayerActivityDto[] Entries, int Total, int Offset, int Limit);

/// <summary>Copies event data into a queue. The worker owns all archive updates and file writes.</summary>
public sealed class PlayerHistoryService : BackgroundService, IEventListener
{
    private sealed class ConnectionSession
    {
        public string Id { get; } = Guid.NewGuid().ToString("N");
        public DateTimeOffset ConnectedAt { get; } = DateTimeOffset.UtcNow;
    }

    public sealed record ConnectionRecord(string Id, DateTimeOffset ConnectedAt, PlayerActivityDto Player, string[]? Rooms = null);
    public sealed record HistoryState(ConnectionRecord[] Connections, PlayerActivityDto[] Activities);
    private sealed record CapturedActivity(ConnectionSession Session, PlayerActivityDto Activity);
    private const int MaxActivities = 100_000;
    private readonly ConditionalWeakTable<IClient, ConnectionSession> _sessions = new();
    private readonly Channel<CapturedActivity> _queue = Channel.CreateBounded<CapturedActivity>(new BoundedChannelOptions(4096) { SingleReader = true });
    private readonly object _gate = new();
    private readonly IEventManager _events;
    private readonly ILogger<PlayerHistoryService> _logger;
    private readonly IDataStore<HistoryState> _store;
    private readonly Dictionary<string, ConnectionRecord> _connections = new(StringComparer.Ordinal);
    private readonly List<PlayerActivityDto> _activities = [];
    private bool _dirty;
    private bool _persistenceAvailable = true;
    private IDisposable? _registration;

    public PlayerHistoryService(IEventManager events, ILogger<PlayerHistoryService> logger, string? archivePath = null)
    {
        _events = events;
        _logger = logger;
        var path = archivePath ?? FinesseDataPaths.GetFile("players.json", "finesse-players.json");
        _store = new JsonFileDataStore<HistoryState>(path);
        try
        {
            // Accept the initial array archive as well as the archive with separate connection records.
            if (File.Exists(path))
            {
                using var document = JsonDocument.Parse(File.ReadAllText(path));
                if (document.RootElement.ValueKind == JsonValueKind.Array)
                {
                    var entries = document.RootElement.Deserialize<PlayerActivityDto[]>(JsonDefaults.Options) ?? [];
                    var sessions = new Dictionary<int, ConnectionSession>();
                    foreach (var entry in entries.OrderBy(e => e.Timestamp))
                    {
                        if (entry.EventType == "connected" || !sessions.ContainsKey(entry.ClientId))
                            sessions[entry.ClientId] = new ConnectionSession();
                        var session = sessions[entry.ClientId];
                        var previous = _connections.GetValueOrDefault(session.Id);
                        Apply(new CapturedActivity(session, entry with { ConnectionId = session.Id }), previous?.ConnectedAt ?? entry.Timestamp);
                    }
                    _dirty = true;
                }
                else
                {
                    var state = _store.Load(new HistoryState([], []));
                    var roomsByConnection = state.Activities.Where(e => !string.IsNullOrWhiteSpace(e.GameCode))
                        .GroupBy(e => e.ConnectionId).ToDictionary(g => g.Key, g => g.Select(e => e.GameCode!).Distinct(StringComparer.OrdinalIgnoreCase).ToArray());
                    foreach (var connection in state.Connections)
                        _connections[connection.Id] = connection with { Rooms = connection.Rooms ?? roomsByConnection.GetValueOrDefault(connection.Id) ?? [] };
                    _activities.AddRange(state.Activities.TakeLast(MaxActivities));
                }
            }
        }
        catch (Exception ex)
        {
            _persistenceAvailable = false;
            _logger.LogError(ex, "Finesse player history could not be loaded. Archive writes are suspended to preserve the original file.");
        }
    }

    public void Enable() => _registration ??= _events.RegisterListener(this);
    public void Disable() { _registration?.Dispose(); _registration = null; }

    [EventListener(EventPriority.Lowest)]
    public void OnClientConnected(IClientConnectedEvent e) => Capture("connected", e.Client, null);

    [EventListener(EventPriority.Lowest)]
    public void OnGamePlayerJoined(IGamePlayerJoinedEvent e) => Capture("joined", e.Player.Client, e.Player.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnGamePlayerLeft(IGamePlayerLeftEvent e) => Capture("left", e.Player.Client, e.Player.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerChat(IPlayerChatEvent e)
    {
        if (!e.IsCancelled) Capture("chat", e.ClientPlayer.Client, e.Game.Code.Code);
    }

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerCompletedTask(IPlayerCompletedTaskEvent e) => Capture("taskCompleted", e.ClientPlayer.Client, e.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerEnterVent(IPlayerEnterVentEvent e) => Capture("ventEntered", e.ClientPlayer.Client, e.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerExitVent(IPlayerExitVentEvent e) => Capture("ventExited", e.ClientPlayer.Client, e.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerStartMeeting(IPlayerStartMeetingEvent e) => Capture("meetingStarted", e.ClientPlayer.Client, e.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerVoted(IPlayerVotedEvent e) => Capture("voted", e.ClientPlayer.Client, e.Game.Code.Code);

    [EventListener(EventPriority.Lowest)]
    public void OnPlayerMurder(IPlayerMurderEvent e)
    {
        if ((e.Result & (MurderResultFlags.FailedError | MurderResultFlags.FailedProtected)) == 0)
            Capture("murdered", e.ClientPlayer.Client, e.Game.Code.Code);
    }

    public void RecordReport(IClient client, string gameCode) => Capture("reported", client, gameCode);

    public HistoricalPlayerDto[] GetPlayers()
    {
        lock (_gate)
        {
            return _connections.Values
                .Where(c => IdentityKey(c.Player) != "")
                .GroupBy(c => IdentityKey(c.Player), StringComparer.OrdinalIgnoreCase)
                .Select(group =>
                {
                    var latest = group.MaxBy(c => c.Player.Timestamp)!.Player;
                    return new HistoricalPlayerDto(group.Key, latest.Name, latest.FriendCode, latest.Address,
                        latest.Version, latest.Platform, latest.Language, group.Min(c => c.ConnectedAt),
                        group.Max(c => c.ConnectedAt), group.Count(),
                        group.Select(c => c.Player.Address).OfType<string>().Where(address => !string.IsNullOrWhiteSpace(address)).Distinct(StringComparer.OrdinalIgnoreCase).ToArray(),
                        group.Select(c => c.Player.Name).Distinct(StringComparer.Ordinal).ToArray(),
                        group.SelectMany(c => c.Rooms ?? (string.IsNullOrWhiteSpace(c.Player.GameCode) ? [] : new[] { c.Player.GameCode })).Distinct(StringComparer.OrdinalIgnoreCase).Order().ToArray());
                })
                .OrderByDescending(p => p.LastConnectedAt).ToArray();
        }
    }

    public PlayerActivityPageDto GetActivities(string? query, string? identity, DateTimeOffset? from,
        DateTimeOffset? to, int offset, int limit)
    {
        offset = Math.Max(0, offset);
        limit = Math.Clamp(limit, 1, 200);
        var term = query?.Trim();
        lock (_gate)
        {
            var matches = _activities.AsEnumerable();
            if (from.HasValue) matches = matches.Where(e => e.Timestamp >= from.Value);
            if (to.HasValue) matches = matches.Where(e => e.Timestamp <= to.Value);
            if (!string.IsNullOrWhiteSpace(identity)) matches = matches.Where(e => ResolveIdentity(e).Equals(identity, StringComparison.OrdinalIgnoreCase));
            if (!string.IsNullOrEmpty(term)) matches = matches.Where(e =>
                string.Join(" ", e.Name, e.FriendCode, e.Address, e.Version, e.Platform, e.GameCode, e.EventType, ResolveIdentity(e))
                    .Contains(term, StringComparison.OrdinalIgnoreCase));
            var results = matches.OrderByDescending(e => e.Timestamp).ToArray();
            return new PlayerActivityPageDto(results.Skip(offset).Take(limit)
                .Select(e => e with { Identity = ResolveIdentity(e) }).ToArray(), results.Length, offset, limit);
        }
    }

    private string ResolveIdentity(PlayerActivityDto activity) => IdentityKey(
        _connections.TryGetValue(activity.ConnectionId, out var connection) ? connection.Player : activity);

    private void Capture(string eventType, IClient client, string? gameCode)
    {
        var session = _sessions.GetValue(client, _ => new ConnectionSession());
        var address = client.Connection?.EndPoint?.Address;
        if (address?.IsIPv4MappedToIPv6 == true) address = address.MapToIPv4();
        // The connection name survives HostOnly mods changing the in-game player name.
        var entry = new PlayerActivityDto(DateTimeOffset.UtcNow, eventType, client.Id, client.Name, client.FriendCode,
            address?.ToString(), client.GameVersion.ToString(), client.PlatformSpecificData?.Platform.ToString(),
            client.Language.ToString(), gameCode, session.Id);
        if (!_queue.Writer.TryWrite(new CapturedActivity(session, entry)))
            _logger.LogWarning("Finesse player activity queue is full or closed. Could not archive {EventType} for client {ClientId}.", eventType, client.Id);
    }

    private void Apply(CapturedActivity captured, DateTimeOffset? connectedAt = null)
    {
        var entry = captured.Activity;
        var previous = _connections.GetValueOrDefault(captured.Session.Id);
        var rooms = (previous?.Rooms ?? []).Concat(string.IsNullOrWhiteSpace(entry.GameCode) ? [] : new[] { entry.GameCode }).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var profile = entry with { FriendCode = string.IsNullOrWhiteSpace(entry.FriendCode) ? previous?.Player.FriendCode : entry.FriendCode.Trim() };
        _connections[captured.Session.Id] = new ConnectionRecord(captured.Session.Id, previous?.ConnectedAt ?? connectedAt ?? captured.Session.ConnectedAt, profile, rooms);
        _activities.Add(entry);
        _dirty = true;
    }

    private void DrainQueue()
    {
        lock (_gate)
        {
            while (_queue.Reader.TryRead(out var captured)) Apply(captured);
            if (_activities.Count > MaxActivities) _activities.RemoveRange(0, _activities.Count - MaxActivities);
        }
    }

    private async Task PersistAsync(CancellationToken token)
    {
        if (!_dirty || !_persistenceAvailable) return;
        HistoryState state;
        lock (_gate) state = new HistoryState(_connections.Values.ToArray(), _activities.ToArray());
        try
        {
            await _store.SaveAsync(state, token);
            _dirty = false;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception ex) { _logger.LogError(ex, "Finesse player history could not be saved. The worker will retry."); }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                DrainQueue();
                await PersistAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally
        {
            _queue.Writer.TryComplete();
            DrainQueue();
            using var flush = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try { await PersistAsync(flush.Token); }
            catch (OperationCanceledException) { _logger.LogError("Finesse player history shutdown flush timed out."); }
        }
    }

    private static string IdentityKey(PlayerActivityDto player) => PlayerIdentity.Key(player.FriendCode, player.Address);
}
