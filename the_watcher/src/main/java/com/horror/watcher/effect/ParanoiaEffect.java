package com.horror.watcher.effect;

import net.minecraft.world.effect.MobEffect;
import net.minecraft.world.effect.MobEffectCategory;

public class ParanoiaEffect extends MobEffect {
    public ParanoiaEffect() {
        super(MobEffectCategory.HARMFUL, 0x541313);
    }

    @Override
    public boolean isDurationEffectTick(int duration, int amplifier) {
        return false;
    }
}
