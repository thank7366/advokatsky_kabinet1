package com.horror.watcher;

import com.horror.watcher.registry.ModEffects;
import com.horror.watcher.registry.ModEntities;
import net.minecraftforge.eventbus.api.IEventBus;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.javafmlmod.FMLJavaModLoadingContext;

@Mod(WatcherMod.MODID)
public class WatcherMod {
    public static final String MODID = "watcher_mod";

    public WatcherMod() {
        IEventBus bus = FMLJavaModLoadingContext.get().getModEventBus();
        ModEntities.ENTITY_TYPES.register(bus);
        ModEffects.MOB_EFFECTS.register(bus);
    }
}
