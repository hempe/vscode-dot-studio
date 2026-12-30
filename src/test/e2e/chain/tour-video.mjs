// The tour video of the website (site/assets/tour.mp4): which chain steps it shows, in this order, and the caption of each. A run with
// VIDEO=1 records these steps (and runs the others of their chapters without recording) and joins their clips. See README.md, "The tour
// video". The steps stay what they are: a clip is the step as every chain run takes it, at real speed; only waits longer than 4 s are
// cut (as in the GIFs), and a step may start or end its clip at a ctx.cue(name) (`from`, `to`).
//
//   step     the step's ID (a step of the chain; the video's order may differ from the chain's)
//   caption  what the clip shows, for the captions (tour.vtt) and the list below the video on the site: plain, the names on the screen
//   before   seconds the first view stays before the step starts (default 0.5)
//   after    seconds the last view stays after the step's checks passed (default 1.5)
//   from     a ctx.cue name of the step: the clip starts there (what the step does before, such as closing the last step's editors, is
//            left out; `before` then does nothing)
//   to       a ctx.cue name of the step: the clip ends there
//   poster   the last frame of this clip is the video's poster image (exactly one entry)
export const TOUR_VIDEO = [
    { step: '2.1', caption: 'Contoso.slnx open in the Solution Explorer: its solution folders and projects', before: 2, after: 2.5 },
    { step: '3.4', from: 'broken-written', caption: 'Build Solution (Ctrl+Shift+B) with an error: CS0029 in the Error List, 1 error in the status bar', after: 3 },
    { step: '3.5', from: 'fixing', caption: 'Broken.cs deleted, built again: no error; the status bar item opens the Error List', to: 'error-list-open' },
    { step: '4.62', caption: 'Manage NuGet Packages... on Shop.Web: Humanizer.Core found on Browse and installed', after: 1.5 },
    { step: '6.4', caption: 'Run Tests in the Testing view; the failed test\'s message opens its peek', after: 1 },
    { step: '7.15', caption: 'Debug > Start New Instance on Shop.Api: stopped at the breakpoint, the values at the ends of the lines', after: 3 },
    { step: '7.19', caption: 'Shop.Web started with dotnet watch (Hot Reload): Index.cshtml edited and saved, the page shows it without a restart', after: 1, poster: true },
    { step: '8.12', caption: 'Entity Framework > Add Migration... AddOrders: dotnet ef in the terminal, the migration under Migrations', after: 1.5 },
];
