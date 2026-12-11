using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

// These tests run unchanged in Launcher.Tests and the Linux host. The source is
// the production transaction consumed by WorldCompositorController, not a model.
public sealed class CaptureRecoveryTransactionTests
{
    private static CaptureRecoveryTransaction Waiting(double at = 0)
    {
        var transaction = new CaptureRecoveryTransaction();
        Assert.True(transaction.SetDemand(true));
        Assert.True(transaction.Begin(at));
        return transaction;
    }

    [Fact]
    public void NoPresentationDemandCannotStartRecovery()
    {
        var transaction = new CaptureRecoveryTransaction();
        Assert.False(transaction.Demand);
        Assert.False(transaction.Begin(123));
        Assert.False(transaction.Waiting);
        Assert.Equal(double.PositiveInfinity, transaction.Deadline);
        Assert.False(transaction.Expired(60000));
        Assert.False(transaction.IsCurrent(transaction.Revision));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(2000)]
    [InlineData(9900)]
    [InlineData(10000)]
    [InlineData(60000)]
    public void LegalPanelSuppressionRetiresWaitAndReturnReceivesNewBudget(double stay)
    {
        var transaction = Waiting(100);
        long previous = transaction.Revision;
        Assert.True(transaction.SetDemand(false));
        Assert.False(transaction.Waiting);
        Assert.False(transaction.IsCurrent(previous));
        Assert.Equal(double.PositiveInfinity, transaction.Deadline);
        Assert.False(transaction.Expired(100 + stay));

        Assert.True(transaction.SetDemand(true));
        Assert.True(transaction.Begin(100 + stay));
        long returning = transaction.Revision;
        Assert.Equal(10100 + stay, transaction.Deadline);
        Assert.False(transaction.TryComplete(previous, 100 + stay));
        Assert.True(transaction.TryComplete(returning, 100 + stay + 1));
        Assert.False(transaction.Waiting);
    }

    [Fact]
    public void FourSecondsThenLegalSuppressionStartsFullNewBudget()
    {
        var transaction = Waiting();
        Assert.Equal(4000, transaction.Elapsed(4000));
        transaction.SetDemand(false);
        transaction.SetDemand(true);
        transaction.Begin(64000);
        Assert.Equal(64000, transaction.StartedAtMs);
        Assert.False(transaction.Expired(70000));
        Assert.True(transaction.Expired(74000));
    }

    [Fact]
    public void InternalSourceLayoutGenerationInvalidationCannotRenewBudget()
    {
        var transaction = Waiting();
        long old = transaction.Revision;
        transaction.Invalidate();
        Assert.False(transaction.IsCurrent(old));
        Assert.True(transaction.Waiting);
        Assert.False(transaction.Begin(4000));
        Assert.Equal(0, transaction.StartedAtMs);
        Assert.Equal(10000, transaction.Deadline);
        Assert.False(transaction.Expired(9999));
        Assert.True(transaction.Expired(10000));
    }

    [Fact]
    public void RepeatedDemandAndBeginNotificationsDoNotSlideDeadline()
    {
        var transaction = Waiting(1000);
        long original = transaction.Revision;
        for (int now = 1001; now <= 11000; now += 17)
        {
            Assert.False(transaction.SetDemand(true));
            Assert.False(transaction.Begin(now));
            Assert.Equal(original, transaction.Revision);
            Assert.Equal(11000, transaction.Deadline);
        }
        Assert.True(transaction.Expired(11000));
    }

    [Theory]
    [InlineData(9999, false, true)]
    [InlineData(10000, true, false)]
    [InlineData(10001, true, false)]
    public void ExactDeadlineRejectsLateSuccessBeforeAnyCompletion(double elapsed, bool expired, bool completed)
    {
        var transaction = Waiting(500);
        Assert.Equal(expired, transaction.Expired(500 + elapsed));
        Assert.Equal(completed, transaction.TryComplete(transaction.Revision, 500 + elapsed));
        Assert.Equal(!completed, transaction.Waiting);
        if (!completed)
            Assert.Equal(10500, transaction.Deadline);
    }

    [Fact]
    public void SuccessfulPresentationInvalidatesOldAsyncReceiptAndStartsNextObligationFresh()
    {
        var transaction = Waiting(100);
        long first = transaction.Revision;
        Assert.True(transaction.TryComplete(first, 110));
        Assert.False(transaction.IsCurrent(first));
        Assert.False(transaction.Waiting);
        Assert.True(transaction.Demand);
        Assert.Equal(double.PositiveInfinity, transaction.Deadline);

        Assert.True(transaction.Begin(20000));
        long second = transaction.Revision;
        Assert.False(transaction.TryComplete(first, 20001));
        Assert.True(transaction.Waiting);
        Assert.Equal(30000, transaction.Deadline);
        Assert.True(transaction.TryComplete(second, 20001));
    }

    [Fact]
    public void RetiredAsyncSuccessCannotCompleteReenteredDemand()
    {
        var transaction = Waiting();
        long pending = transaction.Revision;
        transaction.SetDemand(false);
        transaction.SetDemand(true);
        transaction.Begin(60000);
        Assert.False(transaction.TryComplete(pending, 60001));
        Assert.True(transaction.Waiting);
        Assert.Equal(70000, transaction.Deadline);
    }

    [Fact]
    public void FaultPersistsAcrossLegitimateHideShowAndRequiresExplicitRetry()
    {
        var transaction = Waiting();
        long pending = transaction.Revision;
        transaction.Fault();
        Assert.True(transaction.Faulted);
        Assert.False(transaction.IsCurrent(pending));
        Assert.False(transaction.Begin(12000));
        Assert.False(transaction.TryComplete(transaction.Revision, 12000));
        transaction.SetDemand(false);
        transaction.SetDemand(true);
        Assert.True(transaction.Faulted);
        Assert.False(transaction.Begin(60000));

        transaction.Retry();
        Assert.False(transaction.Faulted);
        Assert.True(transaction.Demand);
        Assert.False(transaction.Waiting);
        Assert.True(transaction.Begin(60000));
        Assert.False(transaction.TryComplete(pending, 60001));
        Assert.True(transaction.Expired(70000));
    }

    [Fact]
    public void RetryCannotCreatePresentationDemandOrResurrectRetiredReceipt()
    {
        var transaction = Waiting();
        long previous = transaction.Revision;
        transaction.Fault();
        transaction.SetDemand(false);
        transaction.Retry();
        Assert.False(transaction.Demand);
        Assert.False(transaction.Begin(60000));
        Assert.False(transaction.IsCurrent(previous));
    }

    [Fact]
    public void FaultRetainsStartForDiagnosticsButInvalidatesAsyncOwnership()
    {
        var transaction = Waiting(250);
        long previous = transaction.Revision;
        transaction.Fault();
        Assert.Equal(250, transaction.StartedAtMs);
        Assert.Equal(10000, transaction.Elapsed(10250));
        Assert.False(transaction.IsCurrent(previous));
        Assert.False(transaction.IsCurrent(transaction.Revision));
    }

    [Fact]
    public void TerminationRetiresWaitWithoutClaimingFaultRecovery()
    {
        var transaction = Waiting(250);
        transaction.Fault();
        long fault = transaction.Revision;
        transaction.Terminate();
        Assert.False(transaction.Demand);
        Assert.False(transaction.Waiting);
        Assert.True(transaction.Faulted);
        Assert.True(transaction.Revision > fault);
        Assert.False(transaction.TryComplete(fault, 500));
    }

    [Fact]
    public void RepeatedSuppressionIsIdempotentAndDoesNotCreateTransactions()
    {
        var transaction = Waiting();
        transaction.SetDemand(false);
        long retired = transaction.Revision;
        for (int i = 0; i < 100; ++i)
        {
            Assert.False(transaction.SetDemand(false));
            Assert.False(transaction.Begin(60000 + i));
            Assert.Equal(retired, transaction.Revision);
        }
    }

    [Fact]
    public void VerifiedIdleObservationDoesNotAllocateANewTransaction()
    {
        var transaction = new CaptureRecoveryTransaction();
        transaction.SetDemand(true);
        long current = transaction.Revision;
        Assert.True(transaction.TryComplete(current, 100));
        Assert.Equal(current, transaction.Revision);
        Assert.False(transaction.Waiting);
    }
}
