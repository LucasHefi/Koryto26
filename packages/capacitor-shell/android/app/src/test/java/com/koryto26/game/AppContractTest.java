package com.koryto26.game;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class AppContractTest {
    @Test
    public void packageIdMatchesReleaseContract() {
        assertEquals("com.koryto26.game", BuildConfig.APPLICATION_ID);
    }
}
