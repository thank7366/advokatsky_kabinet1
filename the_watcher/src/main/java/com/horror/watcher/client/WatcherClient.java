package com.horror.watcher.client;

import com.horror.watcher.WatcherMod;
import com.horror.watcher.entity.WatcherEntity;
import com.horror.watcher.registry.ModEntities;
import net.minecraft.client.model.HumanoidModel;
import net.minecraft.client.renderer.entity.MobRenderer;
import net.minecraft.resources.ResourceLocation;
import net.minecraftforge.api.distmarker.Dist;
import net.minecraftforge.client.event.EntityRenderersEvent;
import net.minecraftforge.eventbus.api.SubscribeEvent;
import net.minecraftforge.fml.common.Mod;

@Mod.EventBusSubscriber(modid = WatcherMod.MODID, bus = Mod.EventBusSubscriber.Bus.MOD, value = Dist.CLIENT)
public final class WatcherClient {
    @SubscribeEvent
    public static void registerRenderers(EntityRenderersEvent.RegisterRenderers event) {
        event.registerEntityRenderer(ModEntities.WATCHER.get(), context ->
                new MobRenderer<WatcherEntity, HumanoidModel<WatcherEntity>>(
                        context,
                        new HumanoidModel<>(context.bakeLayer(net.minecraft.client.model.geom.ModelLayers.PLAYER)),
                        0.4F) {
                    private final ResourceLocation texture =
                            new ResourceLocation("minecraft", "textures/entity/enderman/enderman.png");

                    @Override
                    public ResourceLocation getTextureLocation(WatcherEntity entity) {
                        return texture;
                    }

                    @Override
                    protected void scale(WatcherEntity entity, com.mojang.blaze3d.vertex.PoseStack pose, float partialTick) {
                        pose.scale(1.0F, 1.22F, 1.0F);
                    }
                });
    }

    private WatcherClient() {}
}
