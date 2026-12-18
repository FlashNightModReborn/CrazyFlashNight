[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=600,[switch]$SkipCompile)
$ErrorActionPreference='Stop'
$focusedRun=@{
    DomainId='cfn396-combo'
    TemplateRelativePath='scripts\test-runners\cfn396-combo\TestLoader.as.template'
    SuiteRelativePaths=@('scripts\类定义\org\flashNight\arki\unit\Action\Skill\ComboContractTest.as')
    SuiteFqns=@('org.flashNight.arki.unit.Action.Skill.ComboContractTest')
    AdditionalAsRelativePaths=@(
        'scripts\类定义\org\flashNight\arki\unit\Action\Skill\BladeCombo.as'
        'scripts\类定义\org\flashNight\arki\unit\Action\Skill\FistCombo.as'
        'scripts\类定义\org\flashNight\arki\unit\Action\Skill\ComboEligibility.as'
        'scripts\类定义\org\flashNight\arki\unit\Action\Skill\ComboExecution.as'
        'scripts\类定义\org\flashNight\arki\unit\UnitComponent\Routing\ContainerAttachAction.as'
        'scripts\类定义\org\flashNight\arki\unit\UnitComponent\Routing\RoutingIntent.as'
        'scripts\类定义\org\flashNight\arki\unit\UnitComponent\Routing\RoutingLifecycle.as'
        'scripts\类定义\org\flashNight\arki\unit\UnitComponent\Routing\RoutingRuntime.as'
        'scripts\类定义\org\flashNight\arki\component\Buff\BuffManager.as'
        'scripts\类定义\org\flashNight\arki\component\Buff\MetaBuff.as'
        'scripts\类定义\org\flashNight\arki\component\Buff\Component\TimeLimitComponent.as'
    )
    ExpectedTracePatterns=@(
        '(?m)^ComboContractTest Tests Passed: [1-9][0-9]*\r?$'
        '(?m)^ComboContractTest Tests Failed: 0\r?$'
    )
    SuccessSummary='CFN-396 production Combo and BuffManager logic; native skill timelines remain separate'
    TimeoutSeconds=$TimeoutSeconds
    SkipCompile=$SkipCompile
}
& (Join-Path $PSScriptRoot 'test-runners\run-focused-testloader.ps1') @focusedRun
