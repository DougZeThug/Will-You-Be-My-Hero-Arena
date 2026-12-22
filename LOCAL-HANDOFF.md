# Local handoff: 3D character tools on the Windows desktop

Updated 2026-12-22. What was built in the cloud, what to install at home, and what only the
desktop can answer. The pipeline itself is described in [`art3d/README.md`](art3d/README.md).

## Done in the cloud

- `pnpm art3d`: finds or installs Blender and Godot, then inspects, imports, renders, films,
  compares and exports models. Previews, contact sheets and video need nothing but Blender.
- `pnpm art3d verify`: runs all of it on a temporary mannequin, checks the exported motion bone
  by bone in Godot, and checks that broken models and bad inputs are reported. Passes in the
  cloud container.
- The same self-test passes on a Windows machine at GitHub, from a fresh install. That machine
  has no graphics card, so its last two steps (EEVEE and the Godot picture) are left to you.
- Also tried by hand on five public sample characters (Khronos and three.js, including a Mixamo
  FBX). They are not in the repository.

- The first throw (M1): a neutral 5'8" body on the shared skeleton, with every measured check
  passing. You approved it on 2026-12-22. Open `art3d/shared/rig.blend` in Blender to play it.

No Meshy account, key or credit was used, and no model of Dan or Doug has been made.

## Set up the desktop

In PowerShell, in the repository folder. Needs [Node 24](https://nodejs.org) and
[Git for Windows](https://git-scm.com/download/win), which includes Git LFS.

```powershell
git fetch origin
git switch claude/project-thread-uly43w   # or main, once the pull request is merged
git pull
git lfs install
corepack enable                           # provides pnpm; run once as administrator if it refuses
pnpm install
pnpm art3d setup                          # about 600 MB on first run, into C:\Users\<you>\.cache
pnpm art3d verify
```

`verify` should end with `verify: passed`. Then open
`work\qa\art3d\verify\turnaround\sheet.png` and `work\qa\art3d\verify\animate\preview.mp4`.
If you already have Blender 5.2, `setup` still adds its own pinned copy and leaves yours alone.

If something fails, the message names a fix, and Claude Code can read `report.json` and
`blender.log` beside it.

## Only you can do these

**1. Connect Meshy, when we reach the first model (M2).** Meshy's hosted MCP server replaces
its npm package, which stops working on 2027-03-15. Connecting costs nothing; generating
spends credits. In a terminal:

```powershell
claude mcp add -s user --transport http meshy https://mcp.meshy.ai/mcp
```

Then in Claude Code run `/mcp`, choose `meshy`, then Authenticate. This keeps the sign-in out
of the repository. To give cloud sessions the same access, add it on claude.ai instead:
Customize > Connectors > Add custom connector, with the same address.
([Meshy's guide](https://docs.meshy.ai/en/api/remote-mcp))

**2. Meshy DCC Core, optional.** It lets Claude Code work inside a Blender window you have open,
which helps when you want to point at something. It runs only on Windows x64 and Apple Silicon,
so it could not be tried in the cloud. Repeatable work does not need it.

```powershell
irm https://cdn.meshy.ai/meshy-dcc-core/install.ps1 | iex    # runs Meshy's installer
meshy-dcc telemetry off                                      # it sends daily usage counts otherwise
meshy-dcc install --dcc-type blender --execute --dcc-path "$HOME\.cache\arena-blender\blender-5.2.6-windows-x64\blender.exe"
meshy-dcc doctor
```

The installer starts a background service at sign-in. Set `$env:MESHY_DCC_NO_SERVICE = "1"`
first to avoid that. Skip its Godot connector: it adds files to the `godot/` project.
([Meshy's guide](https://docs.meshy.ai/en/webapp/plugins/meshy-dcc/introduction))

## Check on the desktop

| Not verified yet | How |
|---|---|
| EEVEE and the Godot picture on Windows with a real graphics card | `pnpm art3d verify` runs both as its last two steps |
| Meshy sign-in and its tools | `/mcp` shows `meshy` connected; ask for the credit balance, which is free |
| Meshy DCC Core | `meshy-dcc doctor`, then ask Claude Code to list the objects in the open Blender scene |
| How a real Meshy export behaves | `pnpm art3d inspect` on the first download |
| Frame cost and final look | Needs the real graphics card; not before M3 |

## Next step

M2 in the [roadmap](art3d/README.md#roadmap), the first Meshy model of Doug. It needs your answers in
[`IDENTITY.md`](art3d/characters/IDENTITY.md), Meshy connected as above, and a credit budget. One
model costs 20 credits without texture and 30 with (Meshy's price list, read 2026-12-22).
