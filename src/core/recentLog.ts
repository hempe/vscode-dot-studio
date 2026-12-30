/**
 * The newest lines of the extension's log, kept in memory for Report Issue (services/support): the lines the "Shinobi .NET Studio"
 * channel got, at the level it was set to. Nothing is written anywhere; the report shows them to the user before anything is sent.
 */
export class RecentLog {
    private readonly kept: string[] = [];

    constructor(private readonly size: number, private readonly now: () => Date = () => new Date()) {}

    add(level: string, message: string): void {
        const time = this.now();
        const two = (n: number) => n.toString().padStart(2, '0');
        this.kept.push(`${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}.${time.getMilliseconds().toString().padStart(3, '0')} [${level}] ${message}`);
        if (this.kept.length > this.size) {
            this.kept.splice(0, this.kept.length - this.size);
        }
    }

    /** The newest `count` lines (all kept ones without), oldest first */
    lines(count = this.size): string[] {
        return this.kept.slice(-count);
    }
}

/** The log channel's newest lines (activation/logging.ts adds them) */
export const recentLog = new RecentLog(200);
