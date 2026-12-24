// Add, update and remove WCF service references from the Solution Explorer: the questions asked, the tool install and the messages
const mockWindow = {
    showQuickPick: jest.fn(),
    showInputBox: jest.fn(),
    showOpenDialog: jest.fn(),
    showWarningMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    withProgress: jest.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    createOutputChannel: jest.fn(() => mockOutput),
};
const mockOutput = { appendLine: jest.fn(), show: jest.fn() };
const mockWorkspace: { workspaceFolders: { uri: { fsPath: string } }[] } = { workspaceFolders: [] };

jest.mock('vscode', () => ({
    window: mockWindow,
    workspace: mockWorkspace,
    ProgressLocation: { Notification: 15 },
}), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: jest.fn() } }));
jest.mock('../../../../services/debug/launch/targetFramework', () => ({ extractTargetFrameworks: jest.fn() }));
jest.mock('../../../../services/nuget/packageOperationsService', () => ({ PackageOperationsService: { installPackage: jest.fn() } }));
jest.mock('../../../../services/serviceReferences/svcutil', () => ({ runSvcutil: jest.fn() }));
jest.mock('../../../../services/tools/dotnetTools', () => ({ findTool: jest.fn(), installTool: jest.fn(), restoreTools: jest.fn() }));
jest.mock('../../../../services/serviceReferences/serviceReferenceGenerator', () => ({ generateServiceReference: jest.fn(), removeServiceReference: jest.fn() }));
jest.mock('../../../../services/grpc/grpcReferenceService', () => ({ addGrpcReference: jest.fn() }));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import { SolutionService } from '../../../../services/solution/solutionService';
import { extractTargetFrameworks } from '../../../../services/debug/launch/targetFramework';
import { PackageOperationsService } from '../../../../services/nuget/packageOperationsService';
import { runSvcutil } from '../../../../services/serviceReferences/svcutil';
import { findTool, installTool } from '../../../../services/tools/dotnetTools';
import { generateServiceReference, removeServiceReference } from '../../../../services/serviceReferences/serviceReferenceGenerator';
import {
    addServiceReference, generate, removeServiceReferenceWithConfirmation, updateServiceReference,
} from '../../../../services/serviceReferences/serviceReferenceService';
import type { GenerateOptions } from '../../../../services/serviceReferences/serviceReferenceGenerator';
import { newServiceReference } from '../../../../services/serviceReferences/connectedService';

const WCF = { label: 'WCF Web Service' };
const ENTER_URL = 'Enter URL...';
const BROWSE = 'Browse for WSDL File...';

type InputOptions = { prompt: string; value?: string; validateInput(value: string): string | undefined };

describe('WCF service references', () => {
    let dir: string;
    let projectPath: string;
    let connectedServices: string;

    const generated = () => (generateServiceReference as jest.Mock).mock.calls.map(([options]: [GenerateOptions]) => options);
    const inputBoxes = () => mockWindow.showInputBox.mock.calls.map(([options]: [InputOptions]) => options);

    beforeEach(() => {
        jest.clearAllMocks();
        mockWindow.withProgress.mockImplementation((_options: unknown, task: () => Promise<unknown>) => task());
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-svcref-')));
        projectPath = path.join(dir, 'App', 'App.csproj');
        connectedServices = path.join(dir, 'App', 'Connected Services');
        fs.mkdirSync(path.dirname(projectPath), { recursive: true });
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk" />');
        mockWorkspace.workspaceFolders = [{ uri: { fsPath: dir } }];
        (SolutionService.getActiveSolution as jest.Mock).mockReturnValue({ projects: new Map([[projectPath, {}]]) });
        (extractTargetFrameworks as jest.Mock).mockResolvedValue(['net8.0', 'net48']);
        (findTool as jest.Mock).mockResolvedValue({ scope: 'local', restored: true });
        (generateServiceReference as jest.Mock).mockResolvedValue({ success: true, output: 'svcutil done' });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    /** Answers the WCF questions: the source, the address, the name and the namespace */
    const answerWcf = (source: string, ...inputs: (string | undefined)[]) => {
        mockWindow.showQuickPick.mockResolvedValueOnce(WCF).mockResolvedValueOnce(source);
        inputs.forEach(input => mockWindow.showInputBox.mockResolvedValueOnce(input));
    };

    describe('Add Service Reference', () => {
        it('does nothing for a node outside every project of the solution', async () => {
            await addServiceReference(path.join(dir, 'Elsewhere', 'Connected Services'));
            expect(mockWindow.showQuickPick).not.toHaveBeenCalled();
        });

        it('does nothing without a loaded solution', async () => {
            (SolutionService.getActiveSolution as jest.Mock).mockReturnValue(undefined);
            await addServiceReference(projectPath);
            expect(mockWindow.showQuickPick).not.toHaveBeenCalled();
        });

        it('generates a reference from a URL under Connected Services, named after the service, for the first target framework', async () => {
            answerWcf(ENTER_URL, '  https://example.com/Weather.svc?wsdl  ', 'WeatherService', 'Contoso.Weather');
            await addServiceReference(projectPath);

            const [address, name, namespace] = inputBoxes();
            expect(address.validateInput('https://example.com/x?wsdl')).toBeUndefined();
            expect(address.validateInput('ftp://example.com')).toBe('Enter an http(s) URL');
            expect(name.value).toBeTruthy();
            expect(namespace.value).toBe('WeatherService');

            const [options] = generated();
            expect(options.projectPath).toBe(projectPath);
            expect(options.targetFramework).toBe('net8.0');
            expect(options.reference.folder).toBe(path.join(connectedServices, 'WeatherService'));
            expect(options.reference.options.inputs).toEqual(['https://example.com/Weather.svc?wsdl']);
            expect(options.reference.options.namespaceMappings).toEqual(['*, Contoso.Weather']);
            expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Service reference WeatherService added.');
        });

        it('generates a reference from a WSDL file the user browses to', async () => {
            const wsdl = path.join(dir, 'Orders.wsdl');
            mockWindow.showOpenDialog.mockResolvedValueOnce([{ fsPath: wsdl }]);
            answerWcf(BROWSE, 'Orders', 'Orders');
            await addServiceReference(projectPath);
            expect(generated()[0].reference.options.inputs).toEqual([wsdl]);
        });

        it('stops when the user cancels the file dialog, the address, the name or the namespace', async () => {
            mockWindow.showOpenDialog.mockResolvedValueOnce(undefined);
            answerWcf(BROWSE);
            await addServiceReference(projectPath);
            answerWcf(ENTER_URL, undefined);
            await addServiceReference(projectPath);
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', undefined);
            await addServiceReference(projectPath);
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', undefined);
            await addServiceReference(projectPath);
            expect(generateServiceReference).not.toHaveBeenCalled();
        });

        it('refuses a name that is taken or not an identifier, and a namespace that is not valid', async () => {
            fs.mkdirSync(path.join(connectedServices, 'Taken'), { recursive: true });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', undefined);
            await addServiceReference(projectPath);
            const name = inputBoxes()[1];
            expect(name.validateInput('Taken')).toBe('Taken already exists');
            expect(name.validateInput('has space')).toBe('Use letters, digits, _ and .');
            expect(name.validateInput('Fresh')).toBeUndefined();

            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'Fresh', undefined);
            await addServiceReference(projectPath);
            const namespace = inputBoxes()[4];
            expect(namespace.validateInput('Not valid!')).toBe('Not a valid namespace');
            expect(namespace.validateInput('Contoso.Ok')).toBeUndefined();
        });

        it('says so when the target framework of the project cannot be found', async () => {
            (extractTargetFrameworks as jest.Mock).mockResolvedValue([]);
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Could not determine the target framework of App.csproj.');
            expect(generateServiceReference).not.toHaveBeenCalled();
        });

        it('runs the installed dotnet-svcutil and adds the packages the generated client needs', async () => {
            (findTool as jest.Mock).mockResolvedValue({ scope: 'global', restored: true });
            (PackageOperationsService.installPackage as jest.Mock).mockResolvedValue({ message: 'added System.ServiceModel.Http' });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);

            const [options] = generated();
            await options.svcutil(['--help'], dir);
            expect(runSvcutil).toHaveBeenCalledWith('global', ['--help'], dir);
            await options.addPackage(projectPath, 'System.ServiceModel.Http');
            expect(PackageOperationsService.installPackage).toHaveBeenCalledWith({ projectPath, packageId: 'System.ServiceModel.Http' });
            expect(mockOutput.appendLine).toHaveBeenCalledWith('added System.ServiceModel.Http');
        });

        it('shows the failure with a button to the output when svcutil fails', async () => {
            (generateServiceReference as jest.Mock).mockResolvedValue({ success: false, output: 'error: bad wsdl' });
            mockWindow.showErrorMessage.mockResolvedValueOnce('Show Output');
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            await waitFor(() => expect(mockOutput.show).toHaveBeenCalled());
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Adding service reference A failed.', 'Show Output');
            expect(mockOutput.appendLine).toHaveBeenCalledWith('error: bad wsdl');
            expect(mockOutput.show).toHaveBeenCalled();
            expect(mockWindow.showInformationMessage).not.toHaveBeenCalled();
        });
    });

    describe('installing dotnet-svcutil when it is missing', () => {
        beforeEach(() => (findTool as jest.Mock).mockResolvedValue(undefined));

        it('installs it for the repository, in the workspace folder, and then generates with it', async () => {
            mockWindow.showWarningMessage.mockResolvedValueOnce('Install for this Repository');
            (installTool as jest.Mock).mockResolvedValue({ code: 0, output: 'installed' });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(installTool).toHaveBeenCalledWith('dotnet-svcutil', 'local', { cwd: path.dirname(projectPath), manifestDir: dir, signal: expect.any(AbortSignal) });
            await generated()[0].svcutil([], dir);
            expect(runSvcutil).toHaveBeenCalledWith('local', [], dir);
        });

        it('installs it globally when the user asks', async () => {
            mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
            (installTool as jest.Mock).mockResolvedValue({ code: 0, output: 'installed' });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(installTool).toHaveBeenCalledWith('dotnet-svcutil', 'global', { cwd: path.dirname(projectPath), manifestDir: dir, signal: expect.any(AbortSignal) });
            expect(generateServiceReference).toHaveBeenCalled();
        });

        it('installs next to the project when the project is outside every workspace folder', async () => {
            mockWorkspace.workspaceFolders = [];
            mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
            (installTool as jest.Mock).mockResolvedValue({ code: 0, output: '' });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(installTool).toHaveBeenCalledWith('dotnet-svcutil', 'global', { cwd: path.dirname(projectPath), manifestDir: path.dirname(projectPath), signal: expect.any(AbortSignal) });
        });

        it('does not generate when the user declines the install', async () => {
            mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(installTool).not.toHaveBeenCalled();
            expect(generateServiceReference).not.toHaveBeenCalled();
        });

        it('reports a failed install and does not generate', async () => {
            mockWindow.showWarningMessage.mockResolvedValueOnce('Install for this Repository');
            (installTool as jest.Mock).mockResolvedValue({ code: 1, output: 'no network' });
            answerWcf(ENTER_URL, 'https://example.com/a?wsdl', 'A', 'A');
            await addServiceReference(projectPath);
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Installing dotnet-svcutil failed.', 'Show Output');
            expect(generateServiceReference).not.toHaveBeenCalled();
        });
    });

    describe('generate (Configure tells a failure from a generation that did not start)', () => {
        const reference = () => newServiceReference(path.join(connectedServices, 'A'), 'https://example.com/a?wsdl', 'A', 'net8.0');
        it('true when generated, false when svcutil failed', async () => {
            await expect(generate(projectPath, reference(), 'Updating')).resolves.toBe(true);
            (generateServiceReference as jest.Mock).mockResolvedValue({ success: false, output: '' });
            await expect(generate(projectPath, reference(), 'Updating')).resolves.toBe(false);
        });
        it('undefined when the dotnet-svcutil install was declined', async () => {
            (findTool as jest.Mock).mockResolvedValue(undefined);
            mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
            await expect(generate(projectPath, reference(), 'Updating')).resolves.toBeUndefined();
        });
        it('undefined without a target framework (that is said)', async () => {
            (extractTargetFrameworks as jest.Mock).mockResolvedValue([]);
            await expect(generate(projectPath, reference(), 'Updating')).resolves.toBeUndefined();
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Could not determine the target framework of App.csproj.');
        });
    });

    describe('Update Service Reference', () => {
        const writeReference = (name: string, content: string) => {
            const folder = path.join(connectedServices, name);
            fs.mkdirSync(folder, { recursive: true });
            fs.writeFileSync(path.join(folder, 'ConnectedService.json'), content);
            return folder;
        };

        it('regenerates the reference from its ConnectedService.json', async () => {
            const folder = writeReference('Weather', JSON.stringify({
                ProviderId: 'Microsoft.VisualStudio.ConnectedService.Wcf', Version: '15.0', ExtendedData: { inputs: ['https://example.com/w?wsdl'] },
            }));
            await updateServiceReference(folder);
            const [options] = generated();
            expect(options.reference.folder).toBe(folder);
            expect(options.reference.options.inputs).toEqual(['https://example.com/w?wsdl']);
            expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Service reference Weather updated.');
        });

        it('says what is wrong with a reference whose metadata file is broken', async () => {
            const folder = writeReference('Broken', '{ "ExtendedData": { "inputs": [] } }');
            jest.spyOn(console, 'error').mockImplementation(() => undefined);
            await updateServiceReference(folder);
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('has no inputs'));
            expect(generateServiceReference).not.toHaveBeenCalled();
        });

        it('reports a failed update', async () => {
            (generateServiceReference as jest.Mock).mockResolvedValue({ success: false, output: '' });
            const folder = writeReference('Weather', JSON.stringify({ ExtendedData: { inputs: ['w.wsdl'] } }));
            await updateServiceReference(folder);
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Updating service reference Weather failed.', 'Show Output');
        });

        it('does nothing for a folder outside the projects', async () => {
            await updateServiceReference(path.join(dir, 'Other', 'Connected Services', 'X'));
            expect(generateServiceReference).not.toHaveBeenCalled();
            expect(mockWindow.showErrorMessage).not.toHaveBeenCalled();
        });
    });

    describe('Remove Service Reference', () => {
        it('removes the reference after the user confirms', async () => {
            const folder = path.join(connectedServices, 'Weather');
            mockWindow.showWarningMessage.mockResolvedValueOnce('Remove');
            await removeServiceReferenceWithConfirmation(folder);
            expect(mockWindow.showWarningMessage).toHaveBeenCalledWith(
                "Remove the service reference 'Weather'? Its folder is deleted; packages stay.", { modal: true }, 'Remove');
            expect(removeServiceReference).toHaveBeenCalledWith(projectPath, folder);
        });

        it('keeps the reference when the user cancels', async () => {
            mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
            await removeServiceReferenceWithConfirmation(path.join(connectedServices, 'Weather'));
            expect(removeServiceReference).not.toHaveBeenCalled();
        });

        it('does nothing for a folder outside the projects', async () => {
            await removeServiceReferenceWithConfirmation(path.join(dir, 'Other', 'Connected Services', 'X'));
            expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
        });
    });
});
