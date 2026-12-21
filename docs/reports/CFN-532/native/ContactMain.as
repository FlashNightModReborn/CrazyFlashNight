// Test-only first-frame include for an otherwise empty AS2 FLA.
// Add THIS native/ directory and the frozen game's scripts/类定义 to AS2 classpaths.
import cfn532.*;
stop();
// For a genuine cold benchmark, set cfn532Mode in the FLA BEFORE this include.
if (_root.cfn532Mode=="bench-cold") {
    cfn532.ContactProbe.startBench(this,512,false);
} else if (_root.cfn532Mode=="bench-warm") {
    cfn532.ContactProbe.startBench(this,512,true);
} else {
    cfn532.ContactProbe.runAllTests(this);
}
