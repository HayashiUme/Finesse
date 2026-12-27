## Summary

<!-- What does this change and why? Keep it short. Link the issue if one exists: "Closes #123". -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / internal cleanup
- [ ] Documentation / deployment
- [ ] Localization

## Affected areas

- [ ] `dashboard/` (web UI)
- [ ] `plugin/Impostor/` (Finesse.Plugin)
- [ ] `plugin/Empostor/` (Finesse.Empostor.Plugin)
- [ ] Docs / Docker / CI

## How to test

<!-- Steps for a reviewer to verify the change. -->

1.
2.

## Testing done

- [ ] `npm run build` in `dashboard/` passes (runs `tsc --noEmit` and the Vite build)
- [ ] `npm run test:i18n` passes (en / zh-CN locale parity)
- [ ] `npm run test:connections` and `npm run test:player-names` pass (if related code changed)
- [ ] `dotnet build plugin/Impostor/Finesse.Plugin.csproj -c Release` passes
- [ ] `dotnet build plugin/Empostor/Finesse.Empostor.Plugin.csproj -c Release` passes
- [ ] Not applicable for untouched parts

## Checklist

- [ ] New or changed UI strings are added to both `dashboard/src/localization/locales/en.ts` and `zh-CN.ts`
- [ ] No secrets, tokens, personal data, or local config files committed
- [ ] Screenshots or recordings attached for visual changes (before / after)

## Screenshots

<!-- For UI changes: before / after. Delete this section if not applicable. -->
