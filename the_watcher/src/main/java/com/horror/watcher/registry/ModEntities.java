package com.horror.watcher.registry;

import com.horror.watcher.WatcherMod;
import com.horror.watcher.entity.WatcherEntity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.MobCategory;
import net.minecraftforge.registries.DeferredRegister;
import net.minecraftforge.registries.ForgeRegistries;
import net.minecraftforge.registries.RegistryObject;

public final class ModEntities {
    public static final DeferredRegister<EntityType<?>> ENTITY_TYPES =
            DeferredRegister.create(ForgeRegistries.ENTITY_TYPES, WatcherMod.MODID);

    public static final RegistryObject<EntityType<WatcherEntity>> WATCHER =
            ENTITY_TYPES.register("watcher", () ->
                    EntityType.Builder.<WatcherEntity>of(WatcherEntity::new, MobCategory.MONSTER)
                            .sized(0.75F, 2.4F)
                            .clientTrackingRange(64)
                            .updateInterval(2)
                            .build("watcher"));

    private ModEntities() {}
}
