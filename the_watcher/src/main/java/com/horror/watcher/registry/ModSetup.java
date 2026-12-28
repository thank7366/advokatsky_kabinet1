package com.horror.watcher.registry;

import com.horror.watcher.WatcherMod;
import com.horror.watcher.entity.WatcherEntity;
import net.minecraftforge.event.entity.EntityAttributeCreationEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;

@Mod.EventBusSubscriber(modid = WatcherMod.MODID, bus = Mod.EventBusSubscriber.Bus.MOD)
public final class ModSetup {
    @SubscribeEvent
    public static void registerAttributes(EntityAttributeCreationEvent event) {
        event.put(ModEntities.WATCHER.get(), WatcherEntity.createAttributes().build());
    }

    private ModSetup() {}
}
