using System.Net;

namespace Finesse.Plugin;

// A friend code takes precedence over an address, including on shared networks.
public static class PlayerIdentity
{
    public static string Key(string? friendCode, string? address) => !string.IsNullOrWhiteSpace(friendCode)
        ? "friend:" + friendCode.Trim().ToLowerInvariant()
        : NormalizeAddress(address) is { } ip ? "ip:" + ip : "";

    public static string? NormalizeAddress(string? address) => IPAddress.TryParse(address, out var ip)
        ? (ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip).ToString() : null;

    public static bool Matches(string identity, string? friendCode, string? address) =>
        identity.Length > 0 && identity.Equals(Key(friendCode, address), StringComparison.OrdinalIgnoreCase);
}
