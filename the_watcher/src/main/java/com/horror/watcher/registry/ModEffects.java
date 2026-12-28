package com.horror.watcher.registry;

import com.horror.watcher.WatcherMod;
import com.horror.watcher.effect.ParanoiaEffect;
import net.minecraft.world.effect.MobEffect;
import net.minecraftforge.registries.DeferredRegister;
import net.minecraftforge.registries.ForgeRegistries;
import net.minecraftforge.registries.RegistryObject;

public final class ModEffects {
    public static final DeferredRegister<MobEffect> MOB_EFFECTS =
            DeferredRegister.create(ForgeRegistries.MOB_EFFECTS, WatcherMod.MODID);

    public static final RegistryObject<MobEffect> PARANOIA =
            MOB_EFFECTS.register("paranoia", ParanoiaEffect::new);

    private ModEffects() {}
}
