using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Channels;
using Impostor.Api.Events;
using Impostor.Api.Events.Managers;
using Impostor.Api.Events.Player;
using Impostor.Api.Games;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Finesse.Plugin;

public sealed record ChatMessageDto(string Id, DateTimeOffset Timestamp, string Code, string SessionId,
    string Source, int? SenderClientId, string SenderName, string Message, string Audience,
    int? RecipientClientId, string? RecipientName, string? SenderFriendCode = null, string? SenderAddress = null);
public sealed record ChatHistoryDto(string Code, string Date, string[] Dates, ChatMessageDto[] Messages, bool HasMore);
public sealed record ChatArchiveDto(string Code, string[] Dates);
public sealed record ChatSearchResultDto(ChatMessageDto[] Messages, int Total, int Offset, int Limit);

/// <summary>Event callbacks only enqueue immutable data; a single worker owns all JSON writes.</summary>
public sealed class ChatService : BackgroundService, IEventListener
{
    private sealed class RoomSession { public string Id { get; } = Guid.NewGuid().ToString("N"); }
    private readonly ConditionalWeakTable<IGame, RoomSession> _sessions = new();
    private readonly Channel<ChatMessageDto> _queue = Channel.CreateBounded<ChatMessageDto>(new BoundedChannelOptions(4096) { SingleReader = true });
    private readonly SemaphoreSlim _files = new(1, 1);
    private readonly IEventManager _events;
    private readonly ILogger<ChatService> _logger;
    private readonly string _root;
    private IDisposable? _registration;

    public ChatService(IEventManager events, ILogger<ChatService> logger, string? root = null)
    {
        _events = events;
        _logger = logger;
        _root = root ?? Path.Combine(AppContext.BaseDirectory, "Finesse", "Chats");
    }

    public void Enable() => _registration ??= _events.RegisterListener(this);
    public void Disable() { _registration?.Dispose(); _registration = null; }

    // Impostor executes higher priorities first. Observe late and skip cancelled chat.
    [EventListener(EventPriority.Lowest)]
    public void OnPlayerChat(IPlayerChatEvent e)
    {
        if (e.IsCancelled) return;
        var host = e.Game.Host;
        var client = e.ClientPlayer.Client;
        var address = client.Connection?.EndPoint?.Address;
        if (address?.IsIPv4MappedToIPv6 == true) address = address.MapToIPv4();
        Capture(e.Game, "player", e.ClientPlayer.Client.Id, e.ClientPlayer.Client.Name, e.Message,
            e.SendToAllPlayers ? "room" : "host", e.SendToAllPlayers ? null : host?.Client.Id,
            e.SendToAllPlayers ? null : host?.Client.Name, client.FriendCode, address?.ToString());
    }

    public void RecordPanelMessage(IGame game, string senderName, string message, int? recipientId, string? recipientName) =>
        Capture(game, "panel", null, senderName, message, recipientId is null ? "room" : "private", recipientId, recipientName);

    private void Capture(IGame game, string source, int? senderId, string senderName, string message,
        string audience, int? recipientId, string? recipientName, string? senderFriendCode = null, string? senderAddress = null)
    {
        var entry = new ChatMessageDto(Guid.NewGuid().ToString("N"), DateTimeOffset.UtcNow, NormalizeCode(game.Code.Code),
            _sessions.GetValue(game, _ => new RoomSession()).Id, source, senderId, senderName, message, audience, recipientId, recipientName, senderFriendCode, senderAddress);
        if (!_queue.Writer.TryWrite(entry))
            _logger.LogError("Finesse chat queue is full or closed. Message {Id} in {Code} could not be archived.", entry.Id, entry.Code);
    }

    public static string NormalizeCode(string code)
    {
        var normalized = code.ToUpperInvariant();
        if (!Regex.IsMatch(normalized, "\\A[A-Z]{4,6}\\z", RegexOptions.CultureInvariant))
            throw new ManagementException(400, "chatCodeInvalid");
        return normalized;
    }

    private static string NormalizeDate(string date)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
            throw new ManagementException(400, "chatDateInvalid");
        return parsed.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static string Day(ChatMessageDto message) => message.Timestamp.UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private string HistoryPath(string code, string date) => Path.Combine(_root, date, code, "history.json");
    private string[] DatesFor(string code) => !Directory.Exists(_root) ? [] : Directory.EnumerateDirectories(_root)
        .Select(Path.GetFileName).OfType<string>()
        .Where(date => DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) && File.Exists(HistoryPath(code, date)))
        .OrderDescending(StringComparer.Ordinal).ToArray();

    public async Task<ChatArchiveDto[]> GetArchivesAsync(CancellationToken token)
    {
        await _files.WaitAsync(token);
        try
        {
            if (!Directory.Exists(_root)) return [];
            return Directory.EnumerateDirectories(_root)
                .Where(path => DateOnly.TryParseExact(Path.GetFileName(path), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                .SelectMany(path => Directory.EnumerateDirectories(path)).Where(path => File.Exists(Path.Combine(path, "history.json")))
                .Select(Path.GetFileName).OfType<string>().Where(code => Regex.IsMatch(code, "\\A[A-Z]{4,6}\\z"))
                .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).Select(code => new ChatArchiveDto(code, DatesFor(code))).ToArray();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { throw Unavailable(ex); }
        finally { _files.Release(); }
    }

    public async Task<ChatSearchResultDto> SearchAsync(string? query, string? player, string? code, string? from, string? to, int offset, int limit, CancellationToken token, string? identity = null)
    {
        query = query?.Trim(); player = player?.Trim();
        if (query?.Length > 200 || player?.Length > 100) throw new ManagementException(400, "chatSearchInvalid");
        if (code is not null) code = NormalizeCode(code);
        var fromTime = ParseSearchTime(from, "from");
        var toTime = ParseSearchTime(to, "to");
        if (fromTime is not null && toTime is not null && fromTime > toTime) throw new ManagementException(400, "chatSearchInvalid");
        if (offset < 0 || offset > 1_000_000 || limit is < 1 or > 100) throw new ManagementException(400, "chatSearchInvalid");

        await _files.WaitAsync(token);
        try
        {
            if (!Directory.Exists(_root)) return new([], 0, offset, limit);
            var matches = new List<ChatMessageDto>();
            foreach (var dayPath in Directory.EnumerateDirectories(_root))
            {
                var day = Path.GetFileName(dayPath);
                if (!DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) continue;
                foreach (var roomPath in Directory.EnumerateDirectories(dayPath))
                {
                    var room = Path.GetFileName(roomPath);
                    if (!Regex.IsMatch(room, "\\A[A-Z]{4,6}\\z", RegexOptions.CultureInvariant) || (code is not null && room != code)) continue;
                    var path = Path.Combine(roomPath, "history.json");
                    if (!File.Exists(path)) continue;
                    List<ChatMessageDto> entries;
                    try { entries = await ReadAsync(path, token); }
                    catch (Exception ex) when (ex is JsonException or InvalidDataException)
                    {
                        _logger.LogWarning(ex, "Skipping invalid Finesse chat archive {Path} during search.", path);
                        continue;
                    }
                    foreach (var entry in entries)
                    {
                        if (!string.IsNullOrWhiteSpace(identity) && (entry.Source != "player" || !PlayerIdentity.Matches(identity, entry.SenderFriendCode, entry.SenderAddress))) continue;
                        if (fromTime is not null && entry.Timestamp < fromTime || toTime is not null && entry.Timestamp > toTime) continue;
                        if (!string.IsNullOrEmpty(query) && !entry.Message.Contains(query, StringComparison.OrdinalIgnoreCase)) continue;
                        if (!string.IsNullOrEmpty(player) && !entry.SenderName.Contains(player, StringComparison.OrdinalIgnoreCase) && !(entry.RecipientName?.Contains(player, StringComparison.OrdinalIgnoreCase) ?? false) && !(entry.SenderClientId?.ToString(CultureInfo.InvariantCulture).Contains(player, StringComparison.OrdinalIgnoreCase) ?? false) && !(entry.RecipientClientId?.ToString(CultureInfo.InvariantCulture).Contains(player, StringComparison.OrdinalIgnoreCase) ?? false)) continue;
                        matches.Add(entry);
                    }
                }
            }
            var total = matches.Count;
            var page = matches.OrderByDescending(entry => entry.Timestamp).ThenByDescending(entry => entry.Id, StringComparer.Ordinal).Skip(offset).Take(limit).ToArray();
            return new(page, total, offset, limit);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { throw Unavailable(ex); }
        finally { _files.Release(); }
    }

    private static DateTimeOffset? ParseSearchTime(string? value, string field)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        if (value.Length > 40 || !DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed))
            throw new ManagementException(400, "chatSearchInvalid");
        return parsed.ToUniversalTime();
    }

    public async Task<ChatHistoryDto> GetHistoryAsync(string code, string? date, string? before, string? around, CancellationToken token)
    {
        code = NormalizeCode(code);
        if (date != null) date = NormalizeDate(date);
        if (before != null && !Guid.TryParseExact(before, "N", out _) || around != null && !Guid.TryParseExact(around, "N", out _) || (before is not null && around is not null)) throw new ManagementException(400, "chatCursorInvalid");
        await _files.WaitAsync(token);
        try
        {
            var dates = DatesFor(code);
            date ??= dates.FirstOrDefault() ?? DateTimeOffset.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var all = await ReadAsync(HistoryPath(code, date), token);
            int start, end;
            if (around is not null)
            {
                var center = all.FindIndex(message => message.Id == around);
                if (center < 0) throw new ManagementException(404, "chatMessageNotFound");
                start = Math.Max(0, center - 100);
                end = Math.Min(all.Count, start + 200);
            }
            else
            {
                end = before is null ? all.Count : all.FindIndex(message => message.Id == before);
                if (end < 0) throw new ManagementException(400, "chatCursorInvalid");
                start = Math.Max(0, end - 200);
            }
            return new(code, date, dates, all.Skip(start).Take(end - start).ToArray(), start > 0);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { throw Unavailable(ex); }
        finally { _files.Release(); }
    }

    private static async Task<List<ChatMessageDto>> ReadAsync(string path, CancellationToken token)
    {
        if (!File.Exists(path)) return [];
        var json = await File.ReadAllTextAsync(path, token);
        return JsonSerializer.Deserialize<List<ChatMessageDto>>(json, JsonDefaults.Options) ?? throw new InvalidDataException("Invalid chat archive.");
    }

    private async Task<List<ChatMessageDto>> ReadForAppendAsync(string path, CancellationToken token)
    {
        try { return await ReadAsync(path, token); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            // Keep the damaged file for recovery without blocking new chat in this or other rooms.
            var backup = path + "." + Guid.NewGuid().ToString("N") + ".corrupt";
            File.Move(path, backup);
            _logger.LogError(ex, "Invalid Finesse chat archive preserved at {Backup}; starting a new history file.", backup);
            return [];
        }
    }

    private ManagementException Unavailable(Exception ex)
    {
        _logger.LogError(ex, "Finesse chat archive is unavailable. Existing files will not be overwritten with empty history.");
        return new ManagementException(503, "chatArchiveUnavailable");
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var pending = new List<ChatMessageDto>();
        try
        {
            while (pending.Count > 0 || await _queue.Reader.WaitToReadAsync(stoppingToken))
            {
                while (pending.Count < 128 && _queue.Reader.TryRead(out var message)) pending.Add(message);
                var saved = new HashSet<string>(StringComparer.Ordinal);
                await _files.WaitAsync(stoppingToken);
                try
                {
                    foreach (var group in pending.GroupBy(message => (message.Code, Date: Day(message))))
                    {
                        var path = HistoryPath(group.Key.Code, group.Key.Date);
                        try
                        {
                            var history = await ReadForAppendAsync(path, stoppingToken);
                            var ids = history.Select(message => message.Id).ToHashSet(StringComparer.Ordinal);
                            history.AddRange(group.Where(message => ids.Add(message.Id)));
                            await new JsonFileDataStore<List<ChatMessageDto>>(path, true).SaveAsync(history, stoppingToken);
                            foreach (var message in group) saved.Add(message.Id);
                        }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
                        {
                            _logger.LogError(ex, "Could not persist Finesse chat at {Path}; keeping queued messages for retry. Existing history is preserved.", path);
                        }
                    }
                }
                finally { _files.Release(); }
                pending.RemoveAll(message => saved.Contains(message.Id));
                if (pending.Count > 0) await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            _logger.LogWarning("Finesse chat shutdown timed out; {Count} buffered messages may not have been saved.", pending.Count + _queue.Reader.Count);
        }
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        Disable();
        _queue.Writer.TryComplete();
        // Let the writer drain before cancelling BackgroundService's execution token.
        try { if (ExecuteTask is { } task) await task.WaitAsync(cancellationToken); }
        finally { await base.StopAsync(cancellationToken); }
    }
}
