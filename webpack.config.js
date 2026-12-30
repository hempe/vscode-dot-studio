const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const { ThirdPartyNoticesPlugin } = require('./scripts/thirdPartyNotices');

const { CODICONS, PORTED } = require('./webpack.config.notices');

/** The docs/images files the walkthrough's steps show, as `out/walkthrough/<name>` in package.json */
const WALKTHROUGH_IMAGES = require('./package.json').contributes.walkthroughs
    .flatMap(walkthrough => walkthrough.steps.map(step => path.basename(step.media.image)));


module.exports = [
    // Extension host configuration
    {
        name: 'extension',
        target: 'node',
        entry: './src/extension.ts',
        output: {
            path: path.resolve(__dirname, 'out'),
            filename: 'extension.js',
            // The features loaded when first used (src/features.ts): one file each, read by require() at their first import()
            chunkFilename: 'chunks/[name].js',
            libraryTarget: 'commonjs2'
        },
        externals: {
            vscode: 'commonjs vscode'
        },
        resolve: {
            extensions: ['.ts', '.js']
        },
        module: {
            rules: [
                {
                    test: /\.ts$/,
                    exclude: [/node_modules/, /src\/test/],
                    use: {
                        loader: 'ts-loader',
                        options: {
                            transpileOnly: false,
                            compilerOptions: {
                                noEmitOnError: true,
                                // import() stays import() for webpack, which makes a chunk of it (commonjs would turn it into require())
                                module: 'esnext'
                            }
                        }
                    }
                }
            ]
        },
        plugins: [
            new ThirdPartyNoticesPlugin({ extra: PORTED }),
            // The Getting Started walkthrough's images (package.json `contributes.walkthroughs`): the docs' screenshots, copied so the
            // package holds them (docs/ is not packed) and they stay the ones the screenshot script retakes
            new CopyWebpackPlugin({ patterns: WALKTHROUGH_IMAGES.map(name => ({ from: `docs/images/${name}`, to: `walkthrough/${name}` })) }),
        ],
        devtool: 'nosources-source-map'
    },
    // Webview configuration for React components
    {
        name: 'webview',
        target: 'web',
        entry: {
            'solution-view': './src/webview/solution-view/index.tsx',
            'nuget-view': './src/webview/nuget-view/index.tsx',
            'template-wizard': './src/webview/template-wizard/index.tsx',
            'publish-view': './src/webview/publish-view/index.tsx',
            'configuration-view': './src/webview/configuration-view/index.tsx',
            'options-view': './src/webview/options-view/index.tsx',
            'startup-view': './src/webview/startup-view/index.tsx',
            'properties-view': './src/webview/properties-view/index.tsx',
            'file-properties-view': './src/webview/file-properties-view/index.tsx',
            'refactor-view': './src/webview/refactor-view/index.tsx',
            'error-list': './src/webview/error-list/index.tsx',
            'resx-view': './src/webview/resx-view/index.tsx',
            'editorconfig-view': './src/webview/editorconfig-view/index.tsx',
            'scaffold-wizard': './src/webview/scaffold-wizard/index.tsx',
            'service-reference-view': './src/webview/service-reference-view/index.tsx',
            'openapi-view': './src/webview/openapi-view/index.tsx',
            'ef-reverse-engineer': './src/webview/ef-reverse-engineer/index.tsx',
            'ef-command': './src/webview/ef-command/index.tsx',
            'exception-settings': './src/webview/exception-settings/index.tsx',
            'unused-references': './src/webview/unused-references/index.tsx'
        },
        output: {
            path: path.resolve(__dirname, 'out/webview'),
            filename: '[name]/bundle.js'
        },
        // Webviews load from disk inside VS Code; webpack's 244 KiB default is for websites. Still warns on a real blow-up
        performance: { maxAssetSize: 512 * 1024, maxEntrypointSize: 512 * 1024 },
        resolve: {
            extensions: ['.tsx', '.ts', '.js', '.jsx']
        },
        module: {
            rules: [
                {
                    test: /\.tsx?$/,
                    exclude: /node_modules/,
                    use: {
                        loader: 'ts-loader',
                        options: {
                            configFile: path.resolve(__dirname, 'src/webview/tsconfig.json'),
                            transpileOnly: false,
                            compilerOptions: {
                                noEmitOnError: true
                            }
                        }
                    }
                },
                {
                    test: /\.css$/,
                    use: ['style-loader', 'css-loader']
                }
            ]
        },
        plugins: [
            new ThirdPartyNoticesPlugin({ extra: `${CODICONS}\n\n${PORTED}` }),
            new CopyWebpackPlugin({
                patterns: [
                    {
                        from: 'node_modules/@vscode/codicons/dist/codicon.css',
                        to: 'codicons/codicon.css'
                    },
                    {
                        from: 'node_modules/@vscode/codicons/dist/codicon.ttf',
                        to: 'codicons/codicon.ttf'
                    }
                ]
            })
        ],
        // No eval: the webviews' Content Security Policy doesn't allow it
        devtool: 'source-map'
    }
];