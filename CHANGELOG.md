# Changelog

## [0.17.0](https://github.com/ayeshLK/software-factory/compare/v0.16.0...v0.17.0) (2027-01-02)


### Features

* **control-plane:** add shortcuts for runs that need attention ([#143](https://github.com/ayeshLK/software-factory/issues/143)) ([966cf99](https://github.com/ayeshLK/software-factory/commit/966cf993188229a4d51aee49382e930623a97d57))
* make command timeouts configurable and retry timed-out checks on approval ([#140](https://github.com/ayeshLK/software-factory/issues/140)) ([ca56ef3](https://github.com/ayeshLK/software-factory/commit/ca56ef3c5fff2c500d2928cf87c783e417e771b0))


### Bug Fixes

* **follow-up:** preserve output from failed final checks ([#137](https://github.com/ayeshLK/software-factory/issues/137)) ([d68ecee](https://github.com/ayeshLK/software-factory/commit/d68ecee8bc162ccc181f67d6d6cab144d1455a52))

## [0.16.0](https://github.com/ayeshLK/software-factory/compare/v0.15.0...v0.16.0) (2027-01-01)


### Features

* preserve stopped task work in recoverable snapshots ([#125](https://github.com/ayeshLK/software-factory/issues/125)) ([6dac414](https://github.com/ayeshLK/software-factory/commit/6dac4141ce10ea4af17a6f9537fda4dac795012d))


### Bug Fixes

* **dashboard:** stabilize board layout and clarify rejection and refresh warnings ([#127](https://github.com/ayeshLK/software-factory/issues/127)) ([a0cd991](https://github.com/ayeshLK/software-factory/commit/a0cd991a958c6b62af34cc5d83e06a2b0bb19c9e))
* **follow-up:** preserve literal HTML comment openers and flag potentially hidden text ([#133](https://github.com/ayeshLK/software-factory/issues/133)) ([5137424](https://github.com/ayeshLK/software-factory/commit/5137424b83347101d1a75b4724a4f5ecf385ef8d))
* keep the tester's result when a coder is cancelled before it starts ([#124](https://github.com/ayeshLK/software-factory/issues/124)) ([88ead97](https://github.com/ayeshLK/software-factory/commit/88ead97088b226404609745b6f40f89c79df0572))
* **planning:** require explicit scope for destructive changes ([#129](https://github.com/ayeshLK/software-factory/issues/129)) ([67cdf85](https://github.com/ayeshLK/software-factory/commit/67cdf856ccaee06fbc940520c89a115892d0871a))
* preserve test requests across isolation stops and reject code faults without a coder ([#131](https://github.com/ayeshLK/software-factory/issues/131)) ([f67ef7b](https://github.com/ayeshLK/software-factory/commit/f67ef7b7000d96bf971cfdf0935629f1fe77c22e))

## [0.15.0](https://github.com/ayeshLK/software-factory/compare/v0.14.1...v0.15.0) (2026-12-30)


### Features

* report and resolve review requests that conflict with the design ([#116](https://github.com/ayeshLK/software-factory/issues/116)) ([ca1ee2c](https://github.com/ayeshLK/software-factory/commit/ca1ee2ceb5a2213b32054faf26d0f3acb75c458b))
* run only the new test files in the red check ([#119](https://github.com/ayeshLK/software-factory/issues/119)) ([561fd42](https://github.com/ayeshLK/software-factory/commit/561fd4222d080166f283398a3ab0dfa41d375c13))


### Bug Fixes

* **dashboard:** narrow empty columns and make run states easier to spot ([#118](https://github.com/ayeshLK/software-factory/issues/118)) ([2d69575](https://github.com/ayeshLK/software-factory/commit/2d69575282729fa4dff725d29bc344e8245789ed))

## [0.14.1](https://github.com/ayeshLK/software-factory/compare/v0.14.0...v0.14.1) (2026-12-29)


### Bug Fixes

* **pipeline:** recognize root-relative missing modules in the red check ([#112](https://github.com/ayeshLK/software-factory/issues/112)) ([dbfb5d2](https://github.com/ayeshLK/software-factory/commit/dbfb5d27f45b9d7c5d7d012f8b84b009fe2accf2))

## [0.14.0](https://github.com/ayeshLK/software-factory/compare/v0.13.0...v0.14.0) (2026-12-29)


### Features

* add short run titles to the dashboard and CLI status ([#107](https://github.com/ayeshLK/software-factory/issues/107)) ([3f5cb99](https://github.com/ayeshLK/software-factory/commit/3f5cb992138c0a6cd88e38c326d873d86a1380b7))
* show the coder's last reply when a task gets stuck ([#102](https://github.com/ayeshLK/software-factory/issues/102)) ([025a62e](https://github.com/ayeshLK/software-factory/commit/025a62ea50207c7b2bac9081a13b2413601671b8))


### Bug Fixes

* keep the coder's text out of a saved resume log ([#105](https://github.com/ayeshLK/software-factory/issues/105)) ([ad4da4a](https://github.com/ayeshLK/software-factory/commit/ad4da4aa17bcc3579974ecec9a815f444931b57d))
* keep the work when a run stops over a second test request ([#103](https://github.com/ayeshLK/software-factory/issues/103)) ([8d67a3c](https://github.com/ayeshLK/software-factory/commit/8d67a3cd68fcd42f3fde84f02eeb4e34ec06d9a5))
* reject a task id that contains a path separator ([#108](https://github.com/ayeshLK/software-factory/issues/108)) ([67cd57e](https://github.com/ayeshLK/software-factory/commit/67cd57efcee618340b12966eba9f610878acac81))

## [0.13.0](https://github.com/ayeshLK/software-factory/compare/v0.12.0...v0.13.0) (2026-12-28)


### Features

* judge failed checks and let a person say who is at fault ([#98](https://github.com/ayeshLK/software-factory/issues/98)) ([3e90518](https://github.com/ayeshLK/software-factory/commit/3e905185a547b061059c578a2286861cf31a2faa))
* send judged test faults to the tester, with a blind check of changed assertions ([#99](https://github.com/ayeshLK/software-factory/issues/99)) ([4e07d3f](https://github.com/ayeshLK/software-factory/commit/4e07d3ff3ba0f3741ba77cd04969eef7dad31ad4))

## [0.12.0](https://github.com/ayeshLK/software-factory/compare/v0.11.0...v0.12.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* `watch` now considers only comments from people with write access and GitHub App bots. Set `followUp.comments` to `everyone` for the old behavior.

### Features

* give each agent its own task directions and hold the reviewer to the design ([b1507b1](https://github.com/ayeshLK/software-factory/commit/b1507b19342642a2dfb0a4c1958c15421776aff5))
* keep tests with the tester and send it the reviewer's test findings ([#95](https://github.com/ayeshLK/software-factory/issues/95)) ([9b84636](https://github.com/ayeshLK/software-factory/commit/9b84636efa8894db7669b4905f32f95cf2c5e7d8))
* make agent step time limits configurable ([#90](https://github.com/ayeshLK/software-factory/issues/90)) ([3b22e89](https://github.com/ayeshLK/software-factory/commit/3b22e891f63fc6d4d3a6ebac7e9ab97d3e2b98c9))

## [0.11.0](https://github.com/ayeshLK/software-factory/compare/v0.10.0...v0.11.0) (2026-12-26)


### Features

* **cli:** style planning chat and render streaming Markdown ([#85](https://github.com/ayeshLK/software-factory/issues/85)) ([d873b51](https://github.com/ayeshLK/software-factory/commit/d873b5194a30d9919bf1eb1ab1a81d9c65cf22e8))

## [0.10.0](https://github.com/ayeshLK/software-factory/compare/v0.9.1...v0.10.0) (2026-12-26)


### Features

* finish runs and reclaim worktree space ([#80](https://github.com/ayeshLK/software-factory/issues/80)) ([32661ea](https://github.com/ayeshLK/software-factory/commit/32661ea8f2cda0c454d2ead593de473a003f9f65))


### Bug Fixes

* **gates:** keep the scenario claims a test file already had ([#82](https://github.com/ayeshLK/software-factory/issues/82)) ([de2a0ca](https://github.com/ayeshLK/software-factory/commit/de2a0ca707ef316f1510aec7076e1ca83c55699e))

## [0.9.1](https://github.com/ayeshLK/software-factory/compare/v0.9.0...v0.9.1) (2026-12-25)


### Bug Fixes

* **prompts:** keep reviewer, coder and planner to the approved task ([#77](https://github.com/ayeshLK/software-factory/issues/77)) ([579f6f9](https://github.com/ayeshLK/software-factory/commit/579f6f959612b952babb0d34df0ef7b42bf3d2f0))

## [0.9.0](https://github.com/ayeshLK/software-factory/compare/v0.8.0...v0.9.0) (2026-12-24)


### Features

* **control-plane:** focus run details on the current work item ([#74](https://github.com/ayeshLK/software-factory/issues/74)) ([22acea8](https://github.com/ayeshLK/software-factory/commit/22acea852fdf77c560c7f93505ba535271878a25))


### Bug Fixes

* **run:** set up a run's worktree from the approved plan before its first task ([#72](https://github.com/ayeshLK/software-factory/issues/72)) ([4994031](https://github.com/ayeshLK/software-factory/commit/4994031b22fdc0b8128f20d7c64cc36e66635c8b))

## [0.8.0](https://github.com/ayeshLK/software-factory/compare/v0.7.0...v0.8.0) (2026-12-24)


### Features

* add a tester role and task interface markers ([#65](https://github.com/ayeshLK/software-factory/issues/65)) ([1b5cf59](https://github.com/ayeshLK/software-factory/commit/1b5cf59d64602cac406eaed1dde51f6a2b2d2adc))
* build a task's tests and code in parallel when it declares an interface ([#66](https://github.com/ayeshLK/software-factory/issues/66)) ([3c6b820](https://github.com/ayeshLK/software-factory/commit/3c6b820e912db5b98ced018cb37c98ca17d26ea2))
* **cli:** write a starter that fits the installed harnesses ([#68](https://github.com/ayeshLK/software-factory/issues/68)) ([8094519](https://github.com/ayeshLK/software-factory/commit/80945191ad409fc3815b370e3ef8863f8ab92448))

## [0.7.0](https://github.com/ayeshLK/software-factory/compare/v0.6.0...v0.7.0) (2026-12-24)


### Features

* assign every plan scenario to a task and check its tests claim it ([#54](https://github.com/ayeshLK/software-factory/issues/54)) ([de20fc3](https://github.com/ayeshLK/software-factory/commit/de20fc33eaf16b274af8280af38a8e4fecf3a0eb))
* **control-plane:** approve and reject waiting runs from the dashboard ([#52](https://github.com/ayeshLK/software-factory/issues/52)) ([daad0f4](https://github.com/ayeshLK/software-factory/commit/daad0f4c7d364b5cc22867f9f359c378059a86fc))
* open pull requests without an approval gate ([#58](https://github.com/ayeshLK/software-factory/issues/58)) ([907672a](https://github.com/ayeshLK/software-factory/commit/907672a1bad16525b40d17be72e73861df1ca4b1))


### Bug Fixes

* **run:** start each run from the fetched remote base branch ([#59](https://github.com/ayeshLK/software-factory/issues/59)) ([81d30bf](https://github.com/ayeshLK/software-factory/commit/81d30bf53a290af7819d66091612e9b49cc46b2e))

## [0.6.0](https://github.com/ayeshLK/software-factory/compare/v0.5.1...v0.6.0) (2026-12-22)


### Features

* **cli:** add report --suggest ([#39](https://github.com/ayeshLK/software-factory/issues/39)) ([2d32920](https://github.com/ayeshLK/software-factory/commit/2d32920f682789eb9d0464ad42063eb8d272e8a3))
* **publisher:** draft pull request text from the repository's conventions ([#45](https://github.com/ayeshLK/software-factory/issues/45)) ([c42970e](https://github.com/ayeshLK/software-factory/commit/c42970e385dacda5bec2a914d46aeafffd804af6))
* **run:** reopen a run that a call or time budget stopped ([#49](https://github.com/ayeshLK/software-factory/issues/49)) ([f753052](https://github.com/ayeshLK/software-factory/commit/f7530520597dbe5b04bbd495498497b49f9b3cf9))


### Bug Fixes

* **approve:** re-run the final checks on an unchanged blocked branch ([#47](https://github.com/ayeshLK/software-factory/issues/47)) ([4a04c8b](https://github.com/ayeshLK/software-factory/commit/4a04c8b6ac62c4e4b6508d4261653b5555bdffd0))
* **pipeline:** give tests that a plan makes obsolete an owner ([#43](https://github.com/ayeshLK/software-factory/issues/43)) ([cadd53c](https://github.com/ayeshLK/software-factory/commit/cadd53c6105aa66ca5620a0e02b5b4cc3708ea3f))
* **run:** count only working time against the elapsed-time budget ([#41](https://github.com/ayeshLK/software-factory/issues/41)) ([459013d](https://github.com/ayeshLK/software-factory/commit/459013d383db790e011e4ad0599f23934f48da52))

## [0.5.1](https://github.com/ayeshLK/software-factory/compare/v0.5.0...v0.5.1) (2026-12-21)


### Bug Fixes

* **pipeline:** handle tasks that only verify instead of looping on them ([#36](https://github.com/ayeshLK/software-factory/issues/36)) ([1534958](https://github.com/ayeshLK/software-factory/commit/1534958e4780ffe5a7708ab552388f4b25250446))

## [0.5.0](https://github.com/ayeshLK/software-factory/compare/v0.4.0...v0.5.0) (2026-12-21)


### Features

* **cli:** improve the control-plane UI ([#33](https://github.com/ayeshLK/software-factory/issues/33)) ([22e4729](https://github.com/ayeshLK/software-factory/commit/22e47290728fb2769803104e03e7d875384dbe76))

## [0.4.0](https://github.com/ayeshLK/software-factory/compare/v0.3.0...v0.4.0) (2026-12-21)


### Features

* **cli:** improving software-factory CLI to support a Chat UI ([#28](https://github.com/ayeshLK/software-factory/issues/28)) ([d7b44be](https://github.com/ayeshLK/software-factory/commit/d7b44be41e5d833f993d8d66fdb3d8280f466b9a))


### Bug Fixes

* **verify:** let existing tests cover scenarios a plan carries forward ([#30](https://github.com/ayeshLK/software-factory/issues/30)) ([caee8df](https://github.com/ayeshLK/software-factory/commit/caee8df27b9eb4555419b020bf2c5dcf96ed1fda))

## [0.3.0](https://github.com/ayeshLK/software-factory/compare/v0.2.1...v0.3.0) (2026-12-21)


### Features

* **cli:** add a local control plane dashboard ([#23](https://github.com/ayeshLK/software-factory/issues/23)) ([214d6af](https://github.com/ayeshLK/software-factory/commit/214d6af4bd85e781c4959d456082e17b985944e0))
* **cli:** improving planning phase with conversation style requirement gathering ([#25](https://github.com/ayeshLK/software-factory/issues/25)) ([a919e19](https://github.com/ayeshLK/software-factory/commit/a919e19159ea2b4d1a386e31fc6005aa9fc6f146))

## [0.2.1](https://github.com/ayeshLK/software-factory/compare/v0.2.0...v0.2.1) (2026-12-21)


### Bug Fixes

* **verify:** scope the final traceability check to the run's test files ([#20](https://github.com/ayeshLK/software-factory/issues/20)) ([70f709a](https://github.com/ayeshLK/software-factory/commit/70f709a38269e7f7eb5d376d9740e584acfc689c))

## [0.2.0](https://github.com/ayeshLK/software-factory/compare/v0.1.0...v0.2.0) (2026-12-21)


### Features

* **planning:** archive the plan in a second pull request after merge ([#16](https://github.com/ayeshLK/software-factory/issues/16)) ([309b428](https://github.com/ayeshLK/software-factory/commit/309b428a1181ec610c3659e9f8d1f2290a1f53a9))

## 0.1.0 (2026-12-20)


### Features

* layered user and project configuration under .software-factory ([#6](https://github.com/ayeshLK/software-factory/issues/6)) ([6e4d804](https://github.com/ayeshLK/software-factory/commit/6e4d804dbb1b16cc6b8db01e4763e6604ce3c7ab))


### Bug Fixes

* report the package version from package.json ([#9](https://github.com/ayeshLK/software-factory/issues/9)) ([41f7e4a](https://github.com/ayeshLK/software-factory/commit/41f7e4a89ef08b0e7f4f4eee33eaae7c3db7128c))
