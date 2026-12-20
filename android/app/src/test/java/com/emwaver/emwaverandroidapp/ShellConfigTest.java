package com.emwaver.emwaverandroidapp;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ShellConfigTest {
    @Test
    public void hostMatching() {
        assertTrue(ShellConfig.isAppHost("emwaver.ai"));
        assertTrue(ShellConfig.isAppHost("EMWAVER.AI"));
        assertTrue(ShellConfig.isAppHost("board.emwaver.ai"));
        assertFalse(ShellConfig.isAppHost("notemwaver.ai"));
        assertFalse(ShellConfig.isAppHost("example.com"));
        assertFalse(ShellConfig.isAppHost(null));
        assertFalse(ShellConfig.isAppHost(""));
    }

    @Test
    public void inAppPathFiltering() {
        assertTrue(ShellConfig.isInAppPath("/lib/emwaver/"));
        assertTrue(ShellConfig.isInAppPath("/learn/meet-the-link"));
        assertTrue(ShellConfig.isInAppPath("/app/demo"));
        assertTrue(ShellConfig.isInAppPath("/api/me"));
        assertTrue(ShellConfig.isInAppPath("/fw/latest.bin"));

        assertFalse(ShellConfig.isInAppPath("/"));
        assertFalse(ShellConfig.isInAppPath("/pricing"));
        assertFalse(ShellConfig.isInAppPath("/blog"));
        assertFalse(ShellConfig.isInAppPath("/device"));
        assertFalse(ShellConfig.isInAppPath("/download"));
        assertFalse(ShellConfig.isInAppPath("/mobile"));
    }

    @Test
    public void signInAndRedeemUrls() {
        assertTrue(ShellConfig.isSignInPath("/signin"));
        assertTrue(ShellConfig.isSignInPath("/signin/"));
        assertTrue(ShellConfig.isSignInPath("/login"));
        assertFalse(ShellConfig.isSignInPath("/lib/emwaver/"));

        assertTrue(ShellConfig.isRedeemPath("/api/auth/redeem"));
        assertFalse(ShellConfig.isRedeemPath("/api/auth/handoff"));

        assertNull(ShellConfig.redeemUrl(""));
        assertNull(ShellConfig.redeemUrl(null));
        assertEquals(
            "https://emwaver.ai/api/auth/redeem?code=abc%2B123&next=%2Flib%2Femwaver%2F",
            ShellConfig.redeemUrl("abc+123")
        );
    }

    @Test
    public void userAgentSuffix() {
        assertEquals("EMWaverAndroidApp/2.1.0", ShellConfig.userAgentSuffix("2.1.0"));
        assertEquals("EMWaverAndroidApp/0", ShellConfig.userAgentSuffix(""));
        assertEquals("EMWaverAndroidApp/2.1.0-rc1", ShellConfig.userAgentSuffix("2.1.0-rc1"));
    }
}
