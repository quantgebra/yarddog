/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'config-is-the-base',
      severity: 'error',
      comment:
        "config holds the configuration model that the server, the runtime and the tools share. It must not import " +
        "the runtime, the server, the plugins or the tools, which keeps what the tools install small and the " +
        "dependencies pointing one way.",
      from: { path: '^yarddog-config/src' },
      to: { path: '^yarddog-(runtime|server|plugins|config-tool)/' }
    },
    {
      name: 'runtime-depends-only-on-config',
      severity: 'error',
      comment:
        "The runtime runs processes and deployments and keeps their records. It knows the configuration model and " +
        "nothing of who logs in, how a target is reached, the plugins, the tools or how it is served, so it can be " +
        "used by more than one product.",
      from: { path: '^yarddog-runtime/src' },
      to: { path: '^yarddog-(server|plugins|config-tool)/' }
    },
    {
      name: 'authorization-is-self-contained',
      severity: 'error',
      comment: "Who may do what is the vocabulary of the runtime; it imports neither automation nor deploy.",
      from: { path: '^yarddog-runtime/src/authorization' },
      to: { path: '^yarddog-runtime/src/(automation|deploy)' }
    },
    {
      name: 'plugins-depend-only-on-config',
      severity: 'error',
      comment: "Plugins are written against the contracts in config; they never import the runtime or the server.",
      from: { path: '^yarddog-plugins/src' },
      to: { path: '^yarddog-(runtime|server)/' }
    },
    {
      name: 'config-tool-depends-only-on-config-and-plugins',
      severity: 'error',
      comment:
        "The config tool reads a configuration the way the server does, through config and the plugins, and it never " +
        "imports the runtime or the server, so it can be installed without the database and the web framework.",
      from: { path: '^yarddog-config-tool/src' },
      to: { path: '^yarddog-(runtime|server)/' }
    },
    {
      name: 'nothing-imports-the-config-tool',
      severity: 'error',
      comment: "The config tool is a program for people, so no other package imports it.",
      from: { path: '^yarddog-(config|plugins|runtime|server|skills)/src' },
      to: { path: '^yarddog-config-tool/' }
    },
    {
      name: 'skills-are-standalone',
      severity: 'error',
      comment: "The skills package ships skill definitions and an installer CLI; it depends on no other YardDog package.",
      from: { path: '^yarddog-skills/src' },
      to: { path: '^yarddog-(config|plugins|config-tool|runtime|server)/' }
    },
    {
      name: 'only-server-http-imports-skills',
      severity: 'error',
      comment: "Only yarddog-server's HTTP layer imports yarddog-skills to distribute /api/skills and /llm-tools.",
      from: {
        path: '^yarddog-(config|plugins|config-tool|runtime|server)/src',
        pathNot: '^yarddog-server/src/http/'
      },
      to: { path: '^yarddog-skills/' }
    },
    {
      name: 'server-must-not-import-plugins',
      severity: 'error',
      comment: "Plugins are found and loaded at startup by scanning the plugins folder; the server never imports them.",
      from: { path: '^yarddog-server/src' },
      to: { path: '^yarddog-plugins/' }
    },
    {
      name: 'automation-must-not-know-deploy',
      severity: 'error',
      comment: "The automation module is generic: it must not import the deploy domain, in config or in the runtime.",
      from: { path: '^yarddog-(config|runtime)/src/automation' },
      to: { path: '^yarddog-(config|runtime)/src/deploy' }
    },
    {
      name: 'http-is-a-leaf-of-the-server',
      severity: 'error',
      comment:
        "yarddog-server/http turns http requests into calls on the deploy server and is started by " +
        "yarddog-server/src/Main.ts, so the rest of the server and the whole runtime never import it. The auth " +
        "tool (AuthToolMain.ts), the other program, reads where the server listens to show links at it.",
      from: {
        path: '^yarddog-(runtime/src|server/src)',
        pathNot: '^yarddog-server/src/(http/|Main\\.ts|AuthToolMain\\.ts)'
      },
      to: { path: '^yarddog-server/src/http' }
    },
    {
      name: 'only-http-imports-the-web-framework',
      severity: 'error',
      comment:
        "The web framework and BarnOwl's HTTP gates stay inside yarddog-server/src/http, so no other code depends " +
        "on how requests are served.",
      from: { pathNot: '^yarddog-server/src/http' },
      to: { path: 'node_modules/(\\.pnpm/)?(express|@quantgebra[+/]barnowl-http)' }
    },
    {
      name: 'plugins-are-independent',
      severity: 'error',
      comment:
        "Each yarddog-plugins/src/<vendor>/<kind>/<plugin> folder is one plugin; plugins share code only through config. " +
        "The package download and Compose steps that work on a repository have their own rules below.",
      from: {
        path: '^yarddog-plugins/src/([^/]+/[^/]+/[^/]+)/',
        pathNot: [
          '^yarddog-plugins/src/quantgebra/step/mobula-get-repo-artifacts/',
          '^yarddog-plugins/src/quantgebra/step/maven-get-repo-artifacts/',
          '^yarddog-plugins/src/quantgebra/step/directory-get-package/',
          '^yarddog-plugins/src/quantgebra/step/oci-compose/'
        ]
      },
      to: { path: '^yarddog-plugins/src/', pathNot: '^yarddog-plugins/src/$1/' }
    },
    {
      name: 'mobula-download-step-only-uses-the-mobula-repository',
      severity: 'error',
      comment:
        "The Mobula download step works on Mobula repositories, so it may use the Mobula repository plugin's " +
        "classes, and nothing from any other plugin.",
      from: { path: '^yarddog-plugins/src/quantgebra/step/mobula-get-repo-artifacts/' },
      to: {
        path: '^yarddog-plugins/src/',
        pathNot: [
          '^yarddog-plugins/src/quantgebra/step/mobula-get-repo-artifacts/',
          '^yarddog-plugins/src/quantgebra/package-repository/mobula/'
        ]
      }
    },
    {
      name: 'maven-download-step-only-uses-the-maven-repository',
      severity: 'error',
      comment:
        "The Maven download step works on Maven repositories, so it may use the Maven repository plugin's " +
        "classes, and nothing from any other plugin.",
      from: { path: '^yarddog-plugins/src/quantgebra/step/maven-get-repo-artifacts/' },
      to: {
        path: '^yarddog-plugins/src/',
        pathNot: [
          '^yarddog-plugins/src/quantgebra/step/maven-get-repo-artifacts/',
          '^yarddog-plugins/src/quantgebra/package-repository/maven/'
        ]
      }
    },
    {
      name: 'directory-package-step-only-uses-the-directory-repository',
      severity: 'error',
      comment:
        "The directory package step works on directory package repositories, so it may use that plugin's classes, " +
        "and nothing from any other plugin.",
      from: { path: '^yarddog-plugins/src/quantgebra/step/directory-get-package/' },
      to: {
        path: '^yarddog-plugins/src/',
        pathNot: [
          '^yarddog-plugins/src/quantgebra/step/directory-get-package/',
          '^yarddog-plugins/src/quantgebra/package-repository/directory/'
        ]
      }
    },
    {
      name: 'oci-compose-step-only-uses-the-oci-repository',
      severity: 'error',
      comment:
        "The OCI Compose step works on OCI repositories, so it may use the OCI repository plugin's classes, and " +
        "nothing from any other plugin.",
      from: { path: '^yarddog-plugins/src/quantgebra/step/oci-compose/' },
      to: {
        path: '^yarddog-plugins/src/',
        pathNot: [
          '^yarddog-plugins/src/quantgebra/step/oci-compose/',
          '^yarddog-plugins/src/quantgebra/package-repository/oci/'
        ]
      }
    },
    {
      name: 'login-methods-are-independent',
      comment: 'Local authentication, OIDC and api keys are separate ways of getting in; none may use another.',
      severity: 'error',
      from: { path: '^yarddog-server/src/(http/)?auth/local/' },
      to: { path: '^yarddog-server/src/(http/)?auth/(oidc|apikey)/' }
    },
    {
      name: 'login-methods-are-independent-the-other-way',
      comment: 'Local authentication, OIDC and api keys are separate ways of getting in; none may use another.',
      severity: 'error',
      from: { path: '^yarddog-server/src/(http/)?auth/oidc/' },
      to: { path: '^yarddog-server/src/(http/)?auth/(local|apikey)/' }
    },
    {
      name: 'login-methods-are-independent-a-third-way',
      comment: 'Local authentication, OIDC and api keys are separate ways of getting in; none may use another.',
      severity: 'error',
      from: { path: '^yarddog-server/src/(http/)?auth/apikey/' },
      to: { path: '^yarddog-server/src/(http/)?auth/(local|oidc)/' }
    },
    {
      name: 'no-circular',
      severity: 'warn',
      comment:
        "This dependency is part of a circular relationship. You might want to revise " +
        "your solution (i.e. use dependency inversion, make sure the modules have a single responsibility) ",
      from: {},
      to: {
        circular: true
      }
    },
    {
      name: 'no-orphans',
      comment:
        "This is an orphan module - it's likely not used (anymore?). Either use it or " +
        "remove it. If it's logical this module is an orphan (i.e. it's a config file), " +
        "add an exception for it in your dependency-cruiser configuration. By default " +
        "this rule does not scrutinize dot-files (e.g. .eslintrc.js), TypeScript declaration " +
        "files (.d.ts), tsconfig.json and some of the babel and webpack configs.",
      severity: 'warn',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)[.][^/]+[.](?:js|cjs|mjs|ts|cts|mts|json)$',                  // dot files
          '[.]d[.]ts$',                                                       // TypeScript declaration files
          '(^|/)tsconfig[.]json$',                                            // TypeScript config
          '(^|/)(?:babel|webpack)[.]config[.](?:js|cjs|mjs|ts|cts|mts|json)$' // other configs
        ]
      },
      to: {},
    },
    {
      name: 'no-deprecated-core',
      comment:
        'A module depends on a node core module that has been deprecated. Find an alternative - these are ' +
        "bound to exist - node doesn't deprecate lightly.",
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: [
          'core'
        ],
        path: [
          '^v8/tools/codemap$',
          '^v8/tools/consarray$',
          '^v8/tools/csvparser$',
          '^v8/tools/logreader$',
          '^v8/tools/profile_view$',
          '^v8/tools/profile$',
          '^v8/tools/SourceMap$',
          '^v8/tools/splaytree$',
          '^v8/tools/tickprocessor-driver$',
          '^v8/tools/tickprocessor$',
          '^node-inspect/lib/_inspect$',
          '^node-inspect/lib/internal/inspect_client$',
          '^node-inspect/lib/internal/inspect_repl$',
          '^async_hooks$',
          '^punycode$',
          '^domain$',
          '^constants$',
          '^sys$',
          '^_linklist$',
          '^_stream_wrap$'
        ],
      }
    },
    {
      name: 'not-to-deprecated',
      comment:
        'This module uses a (version of an) npm module that has been deprecated. Either upgrade to a later ' +
        'version of that module, or find an alternative. Deprecated modules are a security risk.',
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: [
          'deprecated'
        ]
      }
    },
    {
      name: 'no-non-package-json',
      severity: 'error',
      comment:
        "This module depends on an npm package that isn't in the 'dependencies' section of your package.json. " +
        "That's problematic as the package either (1) won't be available on live (2 - worse) will be " +
        "available on live with an non-guaranteed version. Fix it by adding the package to the dependencies " +
        "in your package.json.",
      from: {},
      to: {
        dependencyTypes: [
          'npm-no-pkg',
          'npm-unknown'
        ]
      }
    },
    {
      name: 'not-to-unresolvable',
      comment:
        "This module depends on a module that cannot be found ('resolved to disk'). If it's an npm " +
        'module: add it to your package.json. In all other cases you likely already know what to do.',
      severity: 'error',
      from: {},
      to: {
        couldNotResolve: true
      }
    },
    {
      name: 'no-duplicate-dep-types',
      comment:
        "Likely this module depends on an external ('npm') package that occurs more than once " +
        "in your package.json i.e. bot as a devDependencies and in dependencies. This will cause " +
        "maintenance problems later on.",
      severity: 'warn',
      from: {},
      to: {
        moreThanOneDependencyType: true,
        // as it's common to use a devDependency for type-only imports: don't
        // consider type-only dependencyTypes for this rule
        dependencyTypesNot: ["type-only"]
      }
    },

    // rules you might want to tweak for your specific situation:
    {
      name: 'not-to-test',
      comment:
        "This module depends on code within a folder that should only contain tests. As tests don't " +
        "implement functionality this is odd. Either you're writing a test outside the test folder " +
        "or there's something in the test folder that isn't a test.",
      severity: 'error',
      from: {
        pathNot: '^[^/]+/tests/'
      },
      to: {
        path: '^[^/]+/tests/'
      }
    },
    {
      name: 'not-to-spec',
      comment:
        'This module depends on a spec (test) file. The responsibility of a spec file is to test code. ' +
        "If there's something in a spec that's of use to other modules, it doesn't have that single " +
        'responsibility anymore. Factor it out into (e.g.) a separate utility/ helper or a mock.',
      severity: 'error',
      from: {},
      to: {
        path: '[.](?:spec|test)[.](?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$'
      }
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      comment:
        "This module depends on an npm package from the 'devDependencies' section of your " +
        'package.json. It looks like something that ships to production, though. To prevent problems ' +
        "with npm packages that aren't there on production declare it (only!) in the 'dependencies'" +
        'section of your package.json. If this module is development only - add it to the ' +
        'from.pathNot re of the not-to-dev-dep rule in the dependency-cruiser configuration',
      from: {
        path: '^(src)',
        pathNot: '[.](?:spec|test)[.](?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$'
      },
      to: {
        dependencyTypes: [
          'npm-dev',
        ],
        // type only dependencies are not a problem as they don't end up in the
        // production code or are ignored by the runtime.
        dependencyTypesNot: [
          'type-only'
        ],
        pathNot: [
          'node_modules/@types/'
        ]
      }
    },
    {
      name: 'optional-deps-used',
      severity: 'info',
      comment:
        "This module depends on an npm package that is declared as an optional dependency " +
        "in your package.json. As this makes sense in limited situations only, it's flagged here. " +
        "If you use an optional dependency here by design - add an exception to your" +
        "dependency-cruiser configuration.",
      from: {},
      to: {
        dependencyTypes: [
          'npm-optional'
        ]
      }
    },
    {
      name: 'peer-deps-used',
      comment:
        "This module depends on an npm package that is declared as a peer dependency " +
        "in your package.json. This makes sense if your package is e.g. a plugin, but in " +
        "other cases - maybe not so much. If the use of a peer dependency is intentional " +
        "add an exception to your dependency-cruiser configuration. auth-http is middleware for the express " +
        "server that uses it, so it takes express as a peer.",
      severity: 'warn',
      from: {},
      to: {
        dependencyTypes: [
          'npm-peer'
        ]
      }
    }
  ],
  options: {
    // Which modules not to follow further when encountered
    doNotFollow: {
      // path: an array of regular expressions in strings to match against
      path: ['node_modules']
    },

    // Which modules to exclude
    // exclude : {
    //   // path: an array of regular expressions in strings to match against
    //   path: '',
    // },

    // Which modules to exclusively include (array of regular expressions in strings)
    // dependency-cruiser will skip everything that doesn't match this pattern
    // includeOnly : [''],
    includeOnly: "^(yarddog-config-tool/src|yarddog-config/src|yarddog-plugins/src|yarddog-runtime/src|yarddog-skills/src|yarddog-server/src|node_modules/.pnpm/(express|@quantgebra\\+barnowl-http)@)",

    // List of module systems to cruise.
    // When left out dependency-cruiser will fall back to the list of _all_
    // module systems it knows of ('amd', 'cjs', 'es6', 'tsd']). It's the
    // default because it's the safe option. It comes at a performance penalty, though
    // As in practice only commonjs ('cjs') and ecmascript modules ('es6')
    // are in wide use, you can limit the moduleSystems to those.
    // moduleSystems: ['cjs', 'es6'],

    // false: don't look at JSDoc imports (the default)
    // true: detect dependencies in JSDoc-style import statements. 
    // Implies parser: 'tsc', which a.o. means the typescript compiler will need
    // to be installed in the same spot you run dependency-cruiser from.
    // detectJSDocImports: true,

    // false: don't look at imports in ambient module declarations (the default)
    // true: detect imports, re-exports and import-equals declarations inside
    // ambient modules and namespaces. Implies parser: 'tsc'.
    // detectImportsInAmbientModules: true,

    // false: don't look at process.getBuiltinModule calls (the default)
    // true: dependency-cruiser will detect calls to process.getBuiltinModule/
    // globalThis.process.getBuiltinModule as imports.
    // detectProcessBuiltinModuleCalls: true,

    // prefix for links in html, d2, mermaid and dot/ svg output (e.g. 'https://github.com/you/yourrepo/blob/main/'
    // to open it on your online repo or `vscode://file/${process.cwd()}/` to 
    // open it in visual studio code),
    // prefix: `vscode://file/${process.cwd()}/`,

    // suffix for links in output. E.g. put .html here if you use it to link to
    // your coverage reports.
    // suffix: '.html',

    // false (the default): ignore dependencies that only exist before typescript-to-javascript compilation
    // true: also detect dependencies that only exist before typescript-to-javascript compilation
    // 'specify': for each dependency identify whether it only exists before compilation or also after
    tsPreCompilationDeps: true,
    
    // list of extensions to scan that aren't javascript or compile-to-javascript.
    // Empty by default. Only put extensions in here that you want to take into
    // account that are _not_ parsable.
    // extraExtensionsToScan: ['.json', '.jpg', '.png', '.svg', '.webp'],

    // if true combines the package.jsons found from the module up to the base
    // folder the cruise is initiated from. Useful for how (some) mono-repos
    // manage dependencies & dependency definitions.
    // combinedDependencies: false,

    // if true leave symlinks untouched, otherwise use the realpath
    // preserveSymlinks: false,

    // TypeScript project file ('tsconfig.json') to use for
    // (1) compilation and
    // (2) resolution (e.g. with the paths property)
    //
    // The (optional) fileName attribute specifies which file to take (relative to
    // dependency-cruiser's current working directory). When not provided
    // defaults to './tsconfig.json'.
    tsConfig: {
      fileName: 'tsconfig.json'
    },

    // Webpack configuration to use to get resolve options from.
    //
    // The (optional) fileName attribute specifies which file to take (relative
    // to dependency-cruiser's current working directory. When not provided defaults
    // to './webpack.conf.js'.
    //
    // The (optional) 'env' and 'arguments' attributes contain the parameters
    // to be passed if your webpack config is a function and takes them (see 
    //  webpack documentation for details)
    // webpackConfig: {
    //  fileName: 'webpack.config.js',
    //  env: {},
    //  arguments: {}
    // },

    // Babel config ('.babelrc', '.babelrc.json', '.babelrc.json5', ...) to use
    // for compilation
    // babelConfig: {
    //   fileName: '.babelrc',
    // },

    // List of strings you have in use in addition to cjs/ es6 requires
    // & imports to declare module dependencies. Use this e.g. if you've
    // re-declared require, use a require-wrapper or use window.require as
    // a hack.
    // exoticRequireStrings: [],
    
    // options to pass on to enhanced-resolve, the package dependency-cruiser
    // uses to resolve module references to disk. The values below should be
    // suitable for most situations
    //
    // If you use webpack: you can also set these in webpack.conf.js. The set
    // there will override the ones specified here.
    enhancedResolveOptions: {
      // What to consider as an 'exports' field in package.jsons
      exportsFields: ['exports'],
      
      // List of conditions to check for in the exports field.
      // Only works when the 'exportsFields' array is non-empty.
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      
      // The extensions, by default are the same as the ones dependency-cruiser
      // can access (run `npx dependency-cruiser --info` to see which ones that are in
      // _your_ environment). If that list is larger than you need you can pass
      // the extensions you actually use (e.g. ['.js', '.jsx']). This can speed
      // up module resolution, which is the most expensive step.
      // extensions: [".js", ".jsx", ".ts", ".tsx", ".d.ts"],
      
      // What to consider a 'main' field in package.json
      mainFields: ["module", "main", "types", "typings"],
      
      // A list of alias fields in package.jsons
      // See https://github.com/defunctzombie/package-browser-field-spec and
      // the webpack [resolve.alias](https://webpack.js.org/configuration/resolve/#resolvealiasfields)
      // documentation.
      // Defaults to an empty array (= don't use alias fields).
      // aliasFields: ['browser'],
    },

    // skipAnalysisNotInRules will make dependency-cruiser execute 
    // analysis strictly necessary for checking the rule set only. 
    // See https://github.com/sverweij/dependency-cruiser/blob/main/doc/options-reference.md#skipanalysisnotinrules
    skipAnalysisNotInRules: true,
    
    reporterOptions: {
      dot: {
        // Pattern of modules to consolidate to. The default pattern in this configuration
        // collapses everything in node_modules to one folder deep so you see
        // the external modules, but not their innards.
        collapsePattern: 'node_modules/(?:@[^/]+/[^/]+|[^/]+)',

        // Options to tweak the appearance of your graph. See
        // https://github.com/sverweij/dependency-cruiser/blob/main/doc/options-reference.md#reporteroptions
        // If you don't specify a theme dependency-cruiser falls back to a built-in one.
        // theme: {
        //   graph: {
        //     // splines: 'ortho' - straight lines; slow on big graphs
        //     // splines: 'true' - bezier curves; fast but not as nice as ortho
        //     splines: 'true'
        //   },
        // },
      },
      archi: {
        // Pattern of modules to consolidate to.
        collapsePattern: '^(?:packages|src|lib(s?)|app(s?)|bin|test(s?)|spec(s?))/[^/]+|node_modules/(?:@[^/]+/[^/]+|[^/]+)',

        // Options to tweak the appearance of your graph. If you don't specify a
        // theme for 'archi' dependency-cruiser will use the one specified in the
        // dot section above and otherwise use the default one.
        // theme: { },
      },
      text: {
        highlightFocused: true
      },
    }
  }
};
// generated: dependency-cruiser@18.5.0 on 2026-10-04T01:49:20.588Z
