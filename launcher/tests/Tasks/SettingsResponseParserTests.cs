using System.Collections.Generic;
using System.Numerics;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class SettingsResponseParserTests
    {
        public static IEnumerable<object[]> InvalidControlValues()
        {
            foreach (string field in new[] { "requiresReconcile", "applied", "durable", "needsSaveRetry", "migrationPending", "success" })
                foreach (string value in new[] { "null", "0", "1", "\"true\"", "{}", "[]" }) yield return new object[] { field, value };
        }
        private static JObject Failure(string operation = "try_revive") => new JObject {
            ["task"] = "settings_response", ["v"] = 1, ["operation"] = operation, ["success"] = false,
            ["error"] = "revive_unavailable"
        };

        [Theory]
        [MemberData(nameof(InvalidControlValues))]
        public void EveryControlFieldRequiresLiteralBoolean(string field, string value)
        {
            var token = JToken.Parse(value);
            var action = Failure();
            action[field] = token;
            var parsed = SettingsTask.ParseFlashResponseNoThrow(action, "try_revive");
            Assert.True(parsed.Malformed);
            Assert.Equal(field, parsed.FailureField);

            var save = SettingsV2ResponseTests.SaveResponse();
            var target = field switch
            {
                "applied" or "durable" => (JObject)save["outcome"],
                "needsSaveRetry" or "migrationPending" => (JObject)save["state"],
                _ => save
            };
            target[field] = token;
            Assert.False(SettingsV2Response.TryParse(save, "save", out _));
        }

        [Theory]
        [InlineData("apply")]
        [InlineData("save")]
        [InlineData("preview")]
        [InlineData("reconcile")]
        public void AuthorityCommandsCannotBeParsedAsFlatFailures(string command)
        {
            var response = Failure(command);
            response["error"] = "save_unavailable";
            var parsed = SettingsTask.ParseFlashResponseNoThrow(response, command);
            Assert.True(parsed.Malformed);
            Assert.Equal("operation", parsed.FailureField);
        }

        [Fact]
        public void BeforeEffectFailureCannotClaimDurability()
        {
            var response = Failure();
            Assert.False(SettingsTask.ParseFlashResponseNoThrow(response, "try_revive").Malformed);
            response["durable"] = true;
            Assert.True(SettingsTask.ParseFlashResponseNoThrow(response, "try_revive").Malformed);
            var save = SettingsV2ResponseTests.SaveResponse();
            save["outcome"]["durable"] = true;
            Assert.False(SettingsV2Response.TryParse(save, "save", out _));
        }

        [Theory]
        [InlineData("unexpected_after_effect")]
        [InlineData("save_failed")]
        [InlineData("stale_state")]
        public void UnknownActionFailureRequiresAFreshSnapshot(string error)
        {
            var response = Failure();
            response["error"] = error;
            var parsed = SettingsTask.ParseFlashResponseNoThrow(response, "try_revive");
            Assert.False(parsed.Malformed);
            Assert.True(parsed.RequiresReconcile);
        }

        [Fact]
        public void OversizedIntegerNeverEscapesTheParser()
        {
            var response = SettingsV2ResponseTests.SaveResponse();
            response["state"]["revision"] = new JValue(BigInteger.Pow(10, 80));
            Assert.False(SettingsV2Response.TryParse(response, "save", out _));
        }
    }
}
