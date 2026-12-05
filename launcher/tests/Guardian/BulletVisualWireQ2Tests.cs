using System;
using System.Globalization;
using CF7Launcher.Guardian.WorldCompositor;
using Xunit;

namespace CF7Launcher.Tests.Guardian;

public sealed class BulletVisualWireQ2Tests
{
    [Fact]
    public void EveryOptionalMaskReconstructsTheSameFloatsAsTheLegacyPacket()
    {
        for (int mask = 0; mask < 16; mask++)
        {
            float rotation = (mask & 1) != 0 ? -37.25f : 0;
            float sx = (mask & 2) != 0 ? -100 : 100;
            float sy = (mask & 4) != 0 ? 175.5f : 100;
            float alpha = (mask & 8) != 0 ? 42 : 100;
            string row = (3 + BulletVisualCatalog.StyleCapacity * mask) + ",-12.5,1e-7";
            if ((mask & 1) != 0) row += "," + rotation.ToString("R", CultureInfo.InvariantCulture);
            if ((mask & 2) != 0) row += "," + sx.ToString("R", CultureInfo.InvariantCulture);
            if ((mask & 4) != 0) row += "," + sy.ToString("R", CultureInfo.InvariantCulture);
            if ((mask & 8) != 0) row += "," + alpha.ToString("R", CultureInfo.InvariantCulture);
            Assert.True(BulletVisualWireQ2.TryParse("Q2|1|2|3|4|1|0|R;" + row, 8, out var packed));
            Assert.True(BulletVisualFrame.TryParse(FormattableString.Invariant(
                $"2|4|1|0|0|1;3,-12.5,1e-7,{rotation},{sx},{sy},{alpha}"), 8, out var legacy));
            Assert.Equal(legacy.Instances, packed.Instances);
            Assert.Equal(4, packed.Frame);
            Assert.Equal(3, packed.SnapshotSequence);
            Assert.True(packed.NativeOwned);
        }
    }

    [Fact]
    public void EveryAddressAndMaskIsDistinctAndLegacyBootstrapsHighestAddress()
    {
        const int capacity = BulletVisualCatalog.StyleCapacity;
        for (int id = 0; id < capacity; id++)
        {
            for (int mask = 0; mask < 16; mask++)
            {
                string optional = ((mask & 1) != 0 ? ",-91.5" : "") +
                    ((mask & 2) != 0 ? ",-125" : "") + ((mask & 4) != 0 ? ",87.5" : "") +
                    ((mask & 8) != 0 ? ",37.5" : "");
                Assert.True(BulletVisualWireQ2.TryParse(
                    $"Q2|1|7|1|500|1|0|R;{id + capacity * mask},10,20{optional}",
                    capacity, out var frame));
                var item = Assert.Single(frame.Instances);
                Assert.Equal(id, item.Style);
                Assert.Equal((mask & 1) != 0 ? -91.5f : 0, item.Rotation);
                Assert.Equal((mask & 2) != 0 ? -125f : 100, item.ScaleX);
                Assert.Equal((mask & 4) != 0 ? 87.5f : 100, item.ScaleY);
                Assert.Equal((mask & 8) != 0 ? 37.5f : 100, item.Alpha);
            }
            Assert.True(BulletVisualFrame.TryParse(
                $"7|500|1|0|0|1;{id},10,20,0,100,100,100", capacity, out var legacy));
            Assert.Equal(id, Assert.Single(legacy.Instances).Style);
            Assert.True(ChainVisualFrame.TryParse(
                $"1|41|1|500;G,1,{id},0,10,20,0,100,100,100,1,0,0;B,1,1,0,0,0,1,0",
                capacity, out var chain));
            Assert.Equal(id, Assert.Single(chain.Groups).Style);
        }
        Assert.False(BulletVisualFrame.TryParse("7|500|1|0|0|1;256,10,20,0,100,100,100", capacity, out _));
        Assert.False(ChainVisualFrame.TryParse("1|41|1|500;G,1,256,0,10,20,0,100,100,100,1,0,0",
            capacity, out _));
        Assert.False(BulletVisualWireQ2.TryParse("Q1|1|7|1|500|1|0|R;0,10,20", capacity, out _));
    }

    [Fact]
    public void CompositionPreservesQ2IdentityAlongsideIndependentChainIdentity()
    {
        Assert.True(BulletVisualWireQ2.TryParse("Q2|7|2|11|4|0|0|R", 8, out var ordinary));
        var composed = BulletVisualFrame.ComposeOwned(ordinary, Array.Empty<BulletVisualInstance>(), 9, 4);
        Assert.Equal(2, composed.Epoch); Assert.Equal(4, composed.Frame);
        Assert.Equal(11, composed.SnapshotSequence); Assert.Equal(7, composed.OfferId);
        Assert.Equal(9, composed.ChainEpoch); Assert.Equal(4, composed.ChainFrame);
        Assert.True(composed.IsQ2);
    }

    [Theory]
    [InlineData("Q2|1|1|1|0|0|0|R;")]
    [InlineData("Q2|1|1|1|0|1|0|R;0,1,2;")]
    [InlineData("Q2|1|1|1|0|1|0|R;4096,1,2")]
    [InlineData("Q2|1|1|1|0|1|0|Q;0,1,2")]
    [InlineData("Q2|1|1|1|0|1|1|R;0,1,2")]
    [InlineData("Q2|01|1|1|0|1|0|R;0,1,2")]
    [InlineData("Q2|1|1|1|0|1|0|R;0,NaN,2")]
    [InlineData("Q2|1|1|1|0|1|0|R;0,1, 2")]
    [InlineData("Q2|1|1|1|0|1|0|R;2048,1,2,101")]
    public void MalformedOrUnlicensedCoordinatesAreRejectedAtomically(string text)
        => Assert.False(BulletVisualWireQ2.TryParse(text, 8, out _));

    [Fact]
    public void EmptyAndMaximumCompleteSnapshotsHaveIndependentPacketSequences()
    {
        Assert.True(BulletVisualWireQ2.TryParse("Q2|1|1|2|0|0|0|R", 8, out var empty));
        Assert.Empty(empty.Instances);
        string rows = string.Join(';', System.Linq.Enumerable.Repeat("0,10,20", 1024));
        Assert.True(BulletVisualWireQ2.TryParse("Q2|1|1|3|0|1024|0|R;" + rows, 8, out var full));
        Assert.Equal(1024, full.NormalCount);
        Assert.Equal(empty.Frame, full.Frame);
        Assert.True(full.SnapshotSequence > empty.SnapshotSequence);
        Assert.False(BulletVisualWireQ2.TryParse("Q2|1|1|3|0|1025|0|R;" + rows + ";0,10,20", 8, out _));
    }
}
