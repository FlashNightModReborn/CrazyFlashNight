[CmdletBinding()]
param([ValidateRange(1,3600)][int]$TimeoutSeconds=900,
      [ValidateRange(1,3600)][int]$AsyncBehaviorTimeoutSeconds=90)

$focusedRun = @{
    DomainId = 'context-control-lifecycle-native'
    TemplateRelativePath = 'scripts/test-runners/context-control-lifecycle-native/TestLoader.as.template'
    SuiteRelativePaths = @('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/ContextControlLifecycleNativeTest.as')
    SuiteFqns = @('org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.ContextControlLifecycleNativeTest')
    AdditionalAsRelativePaths = @(
        'scripts/类定义/CfxAncientTurretPatch.as',
        'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ContextControlService.as',
        'scripts/类定义/org/flashNight/aven/Coordinator/EventCoordinator.as',
        'scripts/类定义/org/flashNight/neur/Event/LifecycleEventDispatcher.as',
        'scripts/类定义/org/flashNight/neur/ScheduleTimer/TaskManager.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/GunLifecycleBinding.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Initializer/DressupInitializer.as',
        'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Deinitializer/StaticDeinitializer.as'
    )
    ExpectedTracePatterns = @(
        '(?m)^ContextControlLifecycleNativeTest Tests Passed: [1-9][0-9]*\r?$',
        '(?m)^ContextControlLifecycleNativeTest Tests Failed: 0\r?$',
        '(?m)^CFN535_NATIVE\|native_same_path_old\|.*new_clip_created\|.*\r?$',
        '(?m)^CFN535_NATIVE\|native_same_path_new\|.*context_same_path_complete\|.*\r?$',
        '(?m)^CFN535_NATIVE\|production_owner_late_unload_same_ref\|.*after_old_unload_closure\|.*\r?$',
        '(?m)^CFN535_NATIVE\|native_binding_replaced_before_dispose\|.*rebound_gate\|previousActive=false,newLive=true,fireGate=false\r?$',
        '(?m)^CFN535_NATIVE\|native_remove_production_owner\|.*actual_owner_gate\|.*\r?$',
        '(?m)^CFN535_NATIVE\|native_production_grace_after_binding_retire\|.*grace_tail_gate\|.*\r?$',
        '(?m)^CFN535_NATIVE\|native_parent_remove_local_owner\|.*after_phase_wait\|.*\r?$',
        '(?m)^CFN535_NATIVE\|native_remove_throwing_callback\|.*fault_gate\|.*\r?$',
        '(?m)^CFN535_NATIVE\|DONE\|observations_require_review=true\|public_teardown_gate=NOT_APPROVED\r?$'
    )
    SuccessSummary = '#535 原生生命周期断言与回调原始观测；公共 teardown 仍须逐项裁决'
    TimeoutSeconds = $TimeoutSeconds
    AsyncBehaviorTimeoutSeconds = $AsyncBehaviorTimeoutSeconds
}
& (Join-Path $PSScriptRoot 'test-runners/run-focused-testloader.ps1') @focusedRun
