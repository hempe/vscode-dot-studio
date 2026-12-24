import { startupProjectPickItems, startupStatusBarState } from '../../../../services/debug/startupStatusBarModel';

describe('startupStatusBarState', () => {
    const base = { solutionOpen: true, hasStartableProject: true, hasProfileChoice: false };

    it('is hidden without a solution', () => {
        expect(startupStatusBarState({ ...base, solutionOpen: false, startupProject: '/s/Shop.Web/Shop.Web.csproj' }).visible).toBe(false);
    });

    it('shows the startup project by name', () => {
        const state = startupStatusBarState({ ...base, startupProject: '/s/Shop.Web/Shop.Web.csproj', launchProfile: 'https' });
        expect(state).toEqual({ visible: true, text: '$(play) Shop.Web', tooltip: 'Startup project: Shop.Web — click to change' });
    });

    it('adds the launch profile when the project has several', () => {
        const state = startupStatusBarState({ ...base, startupProject: '/s/Shop.Web/Shop.Web.csproj', launchProfile: 'https', hasProfileChoice: true });
        expect(state.text).toBe('$(play) Shop.Web: https');
        expect(state.tooltip).toBe('Startup project: Shop.Web, launch profile https — click to change');
    });

    it('shows no profile when several exist but none is chosen', () => {
        expect(startupStatusBarState({ ...base, startupProject: '/s/A/A.csproj', hasProfileChoice: true }).text).toBe('$(play) A');
    });

    it('shows the startup profile when several projects start', () => {
        const state = startupStatusBarState({ ...base, startupProject: '/s/A/A.csproj', startupProfile: 'Web + Api' });
        expect(state).toEqual({ visible: true, text: '$(play) Web + Api', tooltip: 'Startup profile: Web + Api — click to change' });
    });

    it('offers to choose one when none is set and a project can start', () => {
        expect(startupStatusBarState(base)).toEqual({ visible: true, text: '$(play) Set Startup Project', tooltip: 'No startup project — click to choose one' });
    });

    it('shows a class library that is the startup project by name, like Visual Studio\'s start button, also when no project can start (#135)', () => {
        const state = startupStatusBarState({ ...base, hasStartableProject: false, startupProject: '/s/Data/Data.csproj' });
        expect(state).toEqual({ visible: true, text: '$(play) Data', tooltip: 'Startup project: Data — click to change' });
    });

    it('is hidden when no project can start and none is set', () => {
        expect(startupStatusBarState({ ...base, hasStartableProject: false }).visible).toBe(false);
    });
});

describe('startupProjectPickItems', () => {
    const projects = ['/s/Shop.Web/Shop.Web.csproj', '/s/Shop.Api/Shop.Api.csproj'];

    it('lists the projects that can start, the current one marked', () => {
        const items = startupProjectPickItems({ projects, startupProject: projects[1], hasProfileChoice: false, hasStartupProfiles: false });
        expect(items.map(item => [item.label, item.description, item.action])).toEqual([
            ['Shop.Web', undefined, { kind: 'project', projectPath: projects[0] }],
            ['Shop.Api', '(current)', { kind: 'project', projectPath: projects[1] }],
        ]);
    });

    it('offers the launch profiles of the startup project when it has several', () => {
        const items = startupProjectPickItems({ projects, startupProject: projects[0], launchProfile: 'https', hasProfileChoice: true, hasStartupProfiles: false });
        expect(items[2]).toMatchObject({ label: '$(rocket) Launch Profile...', description: 'https', action: { kind: 'launchProfile', projectPath: projects[0] } });
    });

    it('offers the startup profiles when the solution has some; the active one marks no project current', () => {
        const items = startupProjectPickItems({ projects, startupProject: projects[0], hasProfileChoice: true, hasStartupProfiles: true, startupProfile: 'Both' });
        expect(items.filter(item => item.description === '(current)')).toEqual([]);
        expect(items.map(item => item.label)).toEqual(['Shop.Web', 'Shop.Api', '$(symbol-event) Startup Profile...']);
        expect(items[2]).toMatchObject({ description: 'Both', action: { kind: 'startupProfile' } });
    });

    it('keeps a startup project that is not in the list (a test project set by hand)', () => {
        const items = startupProjectPickItems({ projects, startupProject: '/s/T/T.csproj', hasProfileChoice: false, hasStartupProfiles: false });
        expect(items.map(item => item.label)).toEqual(['Shop.Web', 'Shop.Api', 'T']);
    });
});
